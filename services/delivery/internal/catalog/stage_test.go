//go:build unix

package catalog

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
)

const exampleManifest = `{
	"id":"demo.stats","name":"交付统计","version":"0.1.0",
	"app":"app.mjs","permissions":["workspace.read"],
	"panels":[{"id":"status","title":"状态"}],"commands":["refresh"],
	"config":{"title":{"type":"string","title":"标题","default":"交付"},
		"totals":{"type":"boolean","title":"统计","default":true}}
}`

const exampleModule = `export default {
	apiVersion: "0.1",
	activate(ctx) {
		ctx.panels.register("status", () => ctx.config.title);
		ctx.commands.register("refresh", () => {});
	}
}`

func bundleDir(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, manifestFile), []byte(exampleManifest), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, moduleFile), []byte(exampleModule), 0600); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestManifest(t *testing.T) {
	m, err := parseManifest([]byte(exampleManifest))
	if err != nil || m.Commands[0].Title != "refresh" || m.Panels[0].ID != "status" {
		t.Fatalf("normalization: %+v %v", m, err)
	}
	settings, err := m.settings(map[string]any{"totals": false})
	if err != nil || settings["totals"] != false || settings["title"] != "交付" {
		t.Fatalf("settings %v %v", settings, err)
	}
	for _, in := range []map[string]any{{"other": "x"}, {"totals": "false"}, {"title": "line\nfeed"}, {"title": strings.Repeat("x", 241)}, {"title": nil}} {
		if _, err := m.settings(in); err == nil {
			t.Fatalf("accepted %v", in)
		}
	}
	for _, change := range [][2]string{
		{`"name"`, `"Name"`}, {`"name"`, `"n\u0061me":"a","name"`},
		{"app.mjs", "../app.mjs"}, {"app.mjs", "dist/app.mjs"}, {"app.mjs", "https://example.invalid/app.mjs"},
		{"demo.stats", "__proto__"}, {"demo.stats", "a..b"}, {"0.1.0", "latest"},
		{"workspace.read", "agent.spawn"}, {"workspace.read", "model.call"}, {"workspace.read", "desktop.terminal"},
		{"workspace.read", `workspace.read","workspace.read`}, {"refresh", "status"}, {"refresh", "constructor"},
		{`"refresh"`, `{"id":"refresh","title":"重载","handler":"worker"}`},
		{`"refresh"`, `null`}, {`"status"`, `"../status"`}, {`"title":"状态"`, `"title":"状态","kind":"agent.provider"`},
		{`[{"id":"status","title":"状态"}]`, `[]`}, {`"default":true`, `"default":null`},
		{`"default":true`, `"default":"true"`}, {`"default":true`, `"default":true,"handler":"exec"`},
		{`"totals"`, `"__proto__"`}, {`"boolean"`, `"integer"`},
		{`"app":`, `"worker":"app.mjs","app":`}, {`"app":`, `"agents":[],"app":`},
		{`"app":`, `"models":[],"app":`}, {`"app":`, `"scripts":{},"app":`},
		{`"app":`, `"entrypoints":{},"app":`}, {`"app":`, `"commands":[],"app":`},
	} {
		raw := strings.Replace(exampleManifest, change[0], change[1], 1)
		if _, err := parseManifest([]byte(raw)); err == nil {
			t.Errorf("accepted replacement %s -> %s", change[0], change[1])
		}
	}
}

func TestModulePackaging(t *testing.T) {
	for _, good := range []string{exampleModule, `const a={activate(){}};export {a as default};`, `// import from a comment
		export default {title:"import('x')",activate(){}}`} {
		if !selfContained([]byte(good)) {
			t.Errorf("rejected valid module %s", good)
		}
	}
	for _, bad := range []string{
		"\xff", "export default {}\x00", "#!/bin/sh\nexport default {}",
		`export default {`, `export const a = {}`, `export default {};export default {};`,
		`import "./side.mjs"; export default {};`, `export {default} from "./x.mjs";`,
		`export * from "./x.mjs";export default {};`, `export default {init:()=>import("./x")};`,
		`export default {activate(){return import /* comment */ ("./x")}};`,
		`const lazy=import("./x");export default lazy;`, `export default import.meta.url;`,
	} {
		if selfContained([]byte(bad)) {
			t.Errorf("accepted %q", bad)
		}
	}
}

func TestStageDirectory(t *testing.T) {
	dir := bundleDir(t)
	b, err := readCandidate(dir)
	if err != nil {
		t.Fatal(err)
	}
	expected := sha256.Sum256([]byte(exampleManifest + "\x00" + exampleModule))
	if b.digest != fmt.Sprintf("%x", expected) || b.id != "demo.stats" || !bytes.Equal(b.module, []byte(exampleModule)) {
		t.Fatal("unexpected candidate")
	}
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(dir, link); err != nil {
		t.Fatal(err)
	}
	if _, err := readCandidate(link); err == nil {
		t.Error("followed linked root")
	}

	for name, replace := range map[string]func(string, string) error{
		"symlink":   func(path, other string) error { return os.Symlink(other, path) },
		"hardlink":  func(path, other string) error { return os.Link(other, path) },
		"fifo":      func(path, _ string) error { return syscall.Mkfifo(path, 0600) },
		"directory": func(path, _ string) error { return os.Mkdir(path, 0700) },
		"empty":     func(path, _ string) error { return os.WriteFile(path, nil, 0600) },
		"large": func(path, _ string) error {
			return os.WriteFile(path, []byte(exampleModule+strings.Repeat(" ", 1<<20)), 0600)
		},
	} {
		t.Run(name, func(t *testing.T) {
			dir := bundleDir(t)
			path := filepath.Join(dir, moduleFile)
			other := filepath.Join(bundleDir(t), moduleFile)
			if err := os.Remove(path); err != nil {
				t.Fatal(err)
			}
			if err := replace(path, other); err != nil {
				t.Fatal(err)
			}
			if _, err := readCandidate(dir); err == nil {
				t.Error("accepted invalid input")
			}
		})
	}
	manifest := filepath.Join(dir, manifestFile)
	if err := os.WriteFile(manifest, []byte(exampleManifest+strings.Repeat(" ", 32<<10)), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := readCandidate(dir); err == nil {
		t.Error("accepted oversized manifest")
	}
	dir = bundleDir(t)
	if err := os.WriteFile(filepath.Join(dir, ".env"), []byte("x"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := readCandidate(dir); err == nil {
		t.Error("accepted additional file")
	}
}
