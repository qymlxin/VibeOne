package catalog

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tdewolff/parse/v2"
	"github.com/tdewolff/parse/v2/js"
)

const manifestFile = "plugin.json"
const moduleFile = "app.mjs"

type bundle struct {
	id, digest       string
	manifest, module []byte
}

// Include both files in the identity. JSON forbids unescaped NUL, so no two
// valid packages can be ambiguously split at the separator.
func snapshot(manifest, module []byte) string {
	h := sha256.New()
	h.Write(manifest)
	h.Write([]byte{0})
	h.Write(module)
	return hex.EncodeToString(h.Sum(nil))
}

type moduleVisitor struct {
	defaults int
	external bool
}

func (v *moduleVisitor) Enter(n js.INode) js.IVisitor {
	switch e := n.(type) {
	case *js.ImportStmt, *js.ImportMetaExpr:
		v.external = true
	case *js.LiteralExpr:
		if e.TokenType == js.ImportToken {
			v.external = true
		}
	case *js.ExportStmt:
		if e.Module != nil {
			v.external = true
		}
		if e.Default {
			v.defaults++
		}
		for _, alias := range e.List {
			if string(alias.Binding) == "default" {
				v.defaults++
			}
		}
	}
	return v
}

func (*moduleVisitor) Exit(js.INode) {}

// Check ESM packaging only. Source review by the operator is mandatory because
// a syntactically valid browser App is still trusted JavaScript.
func selfContained(raw []byte) bool {
	if !utf8.Valid(raw) || bytes.IndexByte(raw, 0) >= 0 || bytes.HasPrefix(raw, []byte("#!")) {
		return false
	}
	tree, err := js.Parse(parse.NewInputBytes(bytes.Clone(raw)), js.Options{})
	if err != nil {
		return false
	}
	v := &moduleVisitor{}
	js.Walk(v, tree)
	return v.defaults == 1 && !v.external
}

func unchanged(before, after os.FileInfo) bool {
	return os.SameFile(before, after) && before.Mode() == after.Mode() && before.Size() == after.Size() && before.ModTime().Equal(after.ModTime())
}

func readCandidate(dir string) (bundle, error) {
	var b bundle
	bad := invalid("插件必须是独立目录，仅包含 plugin.json 和 app.mjs 两个普通文件")
	if dir == "" {
		return b, bad
	}
	dir = filepath.Clean(dir)
	before, err := os.Lstat(dir)
	if err != nil || !before.IsDir() {
		return b, bad
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return b, bad
	}
	defer root.Close()
	d, err := root.Open(".")
	if err != nil {
		return b, bad
	}
	defer d.Close()
	initial, err := d.Stat()
	if err != nil || !unchanged(before, initial) {
		return b, bad
	}
	names, err := d.Readdirnames(3)
	if err != nil && err != io.EOF || len(names) != 2 {
		return b, bad
	}
	var original = map[string]os.FileInfo{}
	for _, name := range names {
		if name != manifestFile && name != moduleFile {
			return b, bad
		}
		info, err := root.Lstat(name)
		if err != nil || !regular(info) {
			return b, bad
		}
		original[name] = info
	}
	read := func(name string, maxBytes int64) ([]byte, error) {
		info := original[name]
		if info == nil || info.Size() == 0 || info.Size() > maxBytes {
			return nil, bad
		}
		f, err := openRegular(root, name)
		if err != nil {
			return nil, bad
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil || !regular(st) || !unchanged(info, st) {
			return nil, bad
		}
		raw, err := io.ReadAll(io.LimitReader(f, maxBytes+1))
		if err != nil || int64(len(raw)) != st.Size() {
			return nil, bad
		}
		return raw, nil
	}
	if b.manifest, err = read(manifestFile, 32<<10); err != nil {
		return b, err
	}
	if b.module, err = read(moduleFile, 1<<20); err != nil {
		return b, err
	}
	for name, info := range original {
		st, err := root.Lstat(name)
		if err != nil || !regular(st) || !unchanged(info, st) {
			return b, bad
		}
	}
	final, err := os.Lstat(dir)
	if err != nil || !unchanged(before, final) {
		return b, bad
	}
	m, err := parseManifest(b.manifest)
	if err != nil {
		return b, err
	}
	if !selfContained(b.module) {
		return b, invalid("请使用 UTF-8 的独立 ESM 模块，保留默认导出且不导入其他模块")
	}
	b.id = m.ID
	b.digest = snapshot(b.manifest, b.module)
	return b, nil
}

// Stage is an operator CLI operation. A package is approved for public
// distribution as soon as this transaction commits, even before installation.
func Stage(ctx context.Context, pool *pgxpool.Pool, dir string) (string, error) {
	b, err := readCandidate(dir)
	if err != nil {
		return "", err
	}
	err = pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `INSERT INTO vo_app_packages(plugin,digest,manifest,module)
		VALUES($1,$2,$3,$4) ON CONFLICT(digest) DO NOTHING`, b.id, b.digest, b.manifest, b.module)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			if _, _, err = verified(ctx, tx, b.digest); err != nil {
				return err
			}
		}
		_, err = tx.Exec(ctx, `INSERT INTO vo_app_catalog(plugin,digest) VALUES($1,$2)
			ON CONFLICT(plugin) DO UPDATE SET digest=excluded.digest`, b.id, b.digest)
		return err
	})
	if err != nil {
		return "", err
	}
	return b.digest, nil
}

type reader interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func verified(ctx context.Context, db reader, digest string) (Manifest, []byte, error) {
	var id string
	var raw, module []byte
	if !digestPattern.MatchString(digest) {
		return Manifest{}, nil, missing()
	}
	err := db.QueryRow(ctx, `SELECT plugin,manifest,module FROM vo_app_packages WHERE digest=$1`, digest).Scan(&id, &raw, &module)
	if errors.Is(err, pgx.ErrNoRows) {
		return Manifest{}, nil, missing()
	}
	if err != nil {
		return Manifest{}, nil, err
	}
	m, err := parseManifest(raw)
	if err != nil || id != m.ID || snapshot(raw, module) != digest {
		return Manifest{}, nil, conflict("插件快照校验失败，请联系运维")
	}
	return m, module, nil
}

func Module(ctx context.Context, pool *pgxpool.Pool, digest string) ([]byte, error) {
	_, module, err := verified(ctx, pool, digest)
	return module, err
}
