package host

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"errors"
	"net/http"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed devices.sql
var deviceSchema string

const (
	pairMS = 180_000
	viewMS = 1_800_000
)

func migrateDevices(ctx context.Context, db *pgxpool.Pool) error {
	return pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(8223061001);\n"+deviceSchema)
		return err
	})
}

type deviceOwner struct {
	project, name, owner string
	binding              [32]byte
}

// Config is immutable for the lifetime of a Host. Index by project and person
// once at startup so a read never has to scan all enterprise credentials.
type deviceScopes map[string]map[string]deviceOwner

func newDeviceScopes(c config, origin string) deviceScopes {
	result := deviceScopes{}
	users := make(map[string][32]byte, len(c.credentials))
	for key, user := range c.credentials {
		users[user.ID] = key
	}
	for _, p := range c.Projects {
		members := make(map[string]deviceOwner, len(p.Members))
		for _, m := range p.Members {
			key, ok := users[m.ID]
			if !ok {
				continue
			}
			label := strings.Join([]string{"vo-device-v1", origin, p.ID, m.ID, m.Role, ""}, "\x00")
			binding := sha256.Sum256(append([]byte(label), key[:]...))
			members[m.ID] = deviceOwner{p.ID, p.Name, m.ID, binding}
		}
		result[p.ID] = members
	}
	return result
}
func deviceCode(n int) string {
	raw := make([]byte, n)
	rand.Read(raw)
	return hex.EncodeToString(raw)
}
func deviceDigest(code string) []byte {
	sum := sha256.Sum256([]byte(code))
	return sum[:]
}
func deviceHex(code string, n int) bool {
	return len(code) == n && strings.Trim(code, "0123456789abcdef") == ""
}
func deviceLabel(name string) bool {
	if !validName(name) || len(name) > 64 || strings.TrimSpace(name) != name {
		return false
	}
	for _, c := range name {
		if c == 0x061c || c >= 0x200b && c <= 0x200f || c >= 0x2028 && c <= 0x202e || c >= 0x2060 && c <= 0x206f || c == 0xfeff {
			return false
		}
	}
	return true
}

func (s *Server) deviceTx(ctx context.Context, op func(pgx.Tx) (object, error)) (object, error) {
	var out object
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		var err error
		out, err = op(tx)
		return err
	})
	return out, err
}

// Keep this scheme completely separate from Bearer and from command dispatch.
func (s *Server) devices(ctx context.Context, w http.ResponseWriter, r *http.Request, parts []string) (object, error) {
	get := r.Method == http.MethodGet
	h := r.Header
	if r.URL.RawQuery != "" || r.URL.ForceQuery || len(h.Values("Authorization")) > 1 || len(h.Values("Idempotency-Key")) > 1 {
		return nil, invalid
	}
	var f fields
	if get {
		if r.ContentLength != 0 || len(r.TransferEncoding) != 0 || len(h.Values("Idempotency-Key")) != 0 {
			return nil, invalid
		}
	} else {
		if r.Method != http.MethodPost {
			return nil, missing
		}
		if h.Get("Origin") != s.origin {
			return nil, forbidden
		}
		if len(h.Values("Content-Type")) != 1 {
			return nil, invalid
		}
		if r.ContentLength > 1024 {
			return nil, tooLarge
		}
		r.Body = http.MaxBytesReader(w, r.Body, 1024)
		var err error
		if _, f, err = read(w, r); err != nil {
			return nil, err
		}
	}
	auth := h.Get("Authorization")
	if parts[0] == "projects" {
		key, ok := strings.CutPrefix(auth, "Bearer ")
		u, known := s.policy.credentials[sha256.Sum256([]byte(key))]
		if !ok || !known {
			return nil, unauthorized
		}
		owner, ok := s.devicesByProject[parts[1]][u.ID]
		if !ok {
			return nil, forbidden
		}
		receipt := h.Get("Idempotency-Key")
		if !get && !uuid.MatchString(receipt) {
			return nil, invalid
		}
		return s.deviceTx(ctx, func(tx pgx.Tx) (object, error) {
			if get {
				return owner.list(ctx, tx)
			}
			return owner.update(ctx, tx, receipt, f)
		})
	}
	if len(h.Values("Idempotency-Key")) != 0 {
		return nil, invalid
	}
	if !get && len(parts) == 2 && parts[1] == "claim" {
		name, code := f.str("name"), f.str("code")
		if len(h.Values("Authorization")) != 0 || !f.allowed("name", "code") || !deviceHex(code, 20) || !deviceLabel(name) {
			return nil, invalid
		}
		return s.deviceTx(ctx, func(tx pgx.Tx) (object, error) {
			return s.claimDevice(ctx, tx, name, code)
		})
	}
	token, ok := strings.CutPrefix(auth, "Device ")
	if !ok || !deviceHex(token, 64) {
		return nil, unauthorized
	}
	switch {
	case get && len(parts) == 2 && (parts[1] == "state" || parts[1] == "space"):
	case get && len(parts) == 3 && parts[1] == "sessions":
		if !uuid.MatchString(parts[2]) {
			return nil, invalid
		}
	case !get && len(parts) == 2 && parts[1] == "leave":
		if len(f) != 0 {
			return nil, invalid
		}
	default:
		return nil, missing
	}
	return s.deviceTx(ctx, func(tx pgx.Tx) (object, error) {
		return s.accessDevice(ctx, tx, token, parts)
	})
}

type deviceListing struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Expires int64  `json:"expiresAt"`
	State   string `json:"state"`
}

func (d deviceOwner) list(ctx context.Context, tx pgx.Tx) (object, error) {
	t := txProject{Tx: tx, project: d.project}
	if err := tx.QueryRow(ctx, "SELECT "+nowMS).Scan(&t.now); err != nil {
		return nil, err
	}
	items, err := collect[deviceListing](ctx, t, `SELECT id::text,name,expires,
        CASE WHEN device IS NULL THEN 'issued' WHEN verification IS NOT NULL THEN 'pending' ELSE 'active' END
        FROM chat_devices WHERE project=$1 AND owner=$2 AND binding=$3 AND expires>$4 ORDER BY expires,id`,
		d.project, d.owner, d.binding[:], t.now)
	return object{"now": t.now, "devices": items}, err
}

func (d deviceOwner) start(ctx context.Context, tx pgx.Tx, key string) (object, error) {
	// Serialize quota checks with new issues even on different replicas.
	var now int64
	if _, err := tx.Exec(ctx, "SELECT project FROM chat_projects WHERE project=$1 FOR UPDATE", d.project); err != nil {
		return nil, err
	}
	if err := tx.QueryRow(ctx, "SELECT "+nowMS).Scan(&now); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM chat_devices WHERE id IN
        (SELECT id FROM chat_devices WHERE expires<=$1 ORDER BY expires LIMIT 128 FOR UPDATE SKIP LOCKED)`, now); err != nil {
		return nil, err
	}
	var count int
	var replay bool
	if err := tx.QueryRow(ctx, `SELECT count(*) FILTER(WHERE binding=$4 AND expires>$5),count(*) FILTER(WHERE receipt=$3)>0
         FROM chat_devices WHERE project=$1 AND owner=$2`, d.project, d.owner, key, d.binding[:], now).Scan(&count, &replay); err != nil {
		return nil, err
	}
	if count >= 5 || replay {
		return nil, conflict
	}
	code := deviceCode(10)
	expires := now + pairMS
	var id string
	err := tx.QueryRow(ctx, `INSERT INTO chat_devices(project,owner,binding,receipt,expires,invitation)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING id::text`,
		d.project, d.owner, d.binding[:], key, expires, deviceDigest(code)).Scan(&id)
	return object{"id": id, "code": code, "now": now, "expiresAt": expires}, err
}

func (d deviceOwner) update(ctx context.Context, tx pgx.Tx, key string, f fields) (object, error) {
	id, check := f.str("id"), f.str("verification")
	switch f.str("action") {
	case "start":
		if !f.allowed("action") {
			return nil, invalid
		}
		return d.start(ctx, tx, key)
	case "approve":
		if !f.allowed("action", "id", "verification") || !deviceHex(check, 8) {
			return nil, invalid
		}
	case "revoke":
		if !f.allowed("action", "id") {
			return nil, invalid
		}
	default:
		return nil, invalid
	}
	if !uuid.MatchString(id) {
		return nil, invalid
	}
	var verification []byte
	var expires, now int64
	err := tx.QueryRow(ctx, `SELECT verification,expires FROM chat_devices
        WHERE id=$1 AND project=$2 AND owner=$3 AND binding=$4 FOR UPDATE`,
		id, d.project, d.owner, d.binding[:]).Scan(&verification, &expires)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, missing
	}
	if err != nil {
		return nil, err
	}
	if err := tx.QueryRow(ctx, "SELECT "+nowMS).Scan(&now); err != nil {
		return nil, err
	}
	if now >= expires {
		return nil, missing
	}
	if check == "" {
		_, err = tx.Exec(ctx, "DELETE FROM chat_devices WHERE id=$1", id)
		return object{"id": id}, err
	}
	if verification == nil {
		return nil, conflict
	}
	confirmed := bytes.Equal(verification, deviceDigest(check))
	if confirmed {
		_, err = tx.Exec(ctx, "UPDATE chat_devices SET verification=NULL,expires=$1 WHERE id=$2", now+viewMS, id)
	} else {
		// Commit deletion even if the confirmation was wrong.
		_, err = tx.Exec(ctx, "DELETE FROM chat_devices WHERE id=$1", id)
	}
	return object{"confirmed": confirmed}, err
}

type deviceRecord struct {
	scope        deviceOwner
	id           string
	pending      bool
	expires, now int64
}

func (s *Server) findDevice(ctx context.Context, tx pgx.Tx, code, action string) (deviceRecord, error) {
	query := `SELECT id::text,project,owner,binding,expires,verification IS NOT NULL FROM chat_devices `
	switch action {
	case "claim":
		query += "WHERE invitation=$1 FOR UPDATE"
	case "leave":
		query += "WHERE device=$1 FOR UPDATE"
	default:
		query += "WHERE device=$1 FOR SHARE"
	}
	var d deviceRecord
	var project, owner string
	var binding []byte
	err := tx.QueryRow(ctx, query, deviceDigest(code)).Scan(&d.id, &project, &owner, &binding, &d.expires, &d.pending)
	if errors.Is(err, pgx.ErrNoRows) {
		return d, unauthorized
	}
	if err != nil {
		return d, err
	}
	// Read the time after acquiring the row lock. Never extend an invitation
	// or admit an expired reader that was blocked behind another transaction.
	if err := tx.QueryRow(ctx, "SELECT "+nowMS).Scan(&d.now); err != nil {
		return d, err
	}
	scope, ok := s.devicesByProject[project][owner]
	if d.now >= d.expires || !ok || !bytes.Equal(scope.binding[:], binding) {
		return d, unauthorized
	}
	d.scope = scope
	return d, nil
}

func (s *Server) claimDevice(ctx context.Context, tx pgx.Tx, name, code string) (object, error) {
	d, err := s.findDevice(ctx, tx, code, "claim")
	if err != nil {
		return nil, err
	}
	token, check := deviceCode(32), deviceCode(4)
	_, err = tx.Exec(ctx, `UPDATE chat_devices SET invitation=NULL,device=$1,verification=$2,name=$3 WHERE id=$4`,
		deviceDigest(token), deviceDigest(check), name, d.id)
	return object{"now": d.now, "expiresAt": d.expires, "token": token, "verification": check}, err
}

// Explicit projections exclude role data, member lists, agent and node
// context, usage, lease data, attachments, private resources and tool output.
type deviceSession struct {
	ID      string `json:"id"`
	Title   string `json:"title"`
	Updated int64  `json:"updatedAt"`
	Count   int    `json:"turnCount"`
	Paused  bool   `json:"paused"`
	Active  bool   `json:"active"`
	Queued  int    `json:"queued"`
}
type deviceTurn struct {
	Seq     int    `json:"seq"`
	Status  string `json:"status"`
	Text    string `json:"text"`
	Answer  string `json:"answer"`
	Updated int64  `json:"updatedAt"`
}

func (s *Server) accessDevice(ctx context.Context, tx pgx.Tx, token string, parts []string) (object, error) {
	d, err := s.findDevice(ctx, tx, token, parts[1])
	if err != nil {
		return nil, err
	}
	p := d.scope.project
	switch parts[1] {
	case "leave":
		_, err := tx.Exec(ctx, "DELETE FROM chat_devices WHERE id=$1", d.id)
		return object{"left": true}, err
	case "state":
		out := object{"state": "pending", "now": d.now, "expiresAt": d.expires}
		if !d.pending {
			out["state"] = "active"
			out["project"] = object{"id": p, "name": d.scope.name}
		}
		return out, nil
	}
	if d.pending {
		return nil, forbidden
	}
	t := txProject{Tx: tx, project: p, now: d.now}
	if parts[1] == "space" {
		sessions, err := collect[deviceSession](ctx, t, `SELECT id,title,updated,turns,paused,active,queued
            FROM chat_sessions WHERE project=$1 AND NOT archived ORDER BY updated DESC,ordinal DESC LIMIT 100`, p)
		return object{"sessions": sessions}, err
	}
	id := parts[2]
	var title string
	err = tx.QueryRow(ctx, `SELECT title FROM chat_sessions WHERE project=$1 AND id=$2 AND NOT archived FOR SHARE`, p, id).Scan(&title)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, missing
	}
	if err != nil {
		return nil, err
	}
	turns, err := collect[deviceTurn](ctx, t, `SELECT seq,status,prompt,answer,updated FROM chat_turns
        WHERE project=$1 AND session=$2 ORDER BY seq DESC LIMIT 20`, p, id)
	slices.Reverse(turns)
	return object{"title": title, "turns": turns}, err
}
