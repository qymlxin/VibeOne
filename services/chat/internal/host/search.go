package host

import (
	"bytes"
	"context"
	"errors"
	"math"
	"net/http"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	lookupLimit = 4096
	lookupBytes = 1 << 20
	lookupHits  = 20
)

func (s *Server) initLookup(ctx context.Context) error {
	// Leave ordinary reads, writes and node heartbeats their own pool capacity.
	s.historySlots = make(chan struct{}, 4)
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(8223061001);
          CREATE INDEX IF NOT EXISTS chat_lookup_order ON chat_turns(project,ticket DESC)`)
		return err
	})
}

func (s *Server) lookup(ctx context.Context, w http.ResponseWriter, r *http.Request, p string) (object, error) {
	if r.Header.Get("Origin") != s.origin {
		return nil, forbidden
	}
	if r.URL.RawQuery != "" || r.URL.ForceQuery || len(r.Header.Values("Idempotency-Key")) != 0 ||
		len(r.Header.Values("Content-Type")) != 1 {
		return nil, invalid
	}
	if r.ContentLength > 1024 {
		return nil, tooLarge
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	_, f, err := read(w, r)
	if err != nil {
		return nil, err
	}
	q, before := strings.TrimSpace(f.str("query")), f.str("before")
	if !f.allowed("query", "before") || q == "" || utf8.RuneCountInString(q) > 80 || strings.IndexFunc(q, unicode.IsControl) >= 0 ||
		f["before"] != nil && !uuid.MatchString(before) {
		return nil, invalid
	}

	return s.historySnapshot(ctx, func(ctx context.Context, tx pgx.Tx) (object, error) {
		edge := int64(math.MaxInt64)
		if before != "" {
			err := tx.QueryRow(ctx, "SELECT ticket FROM chat_turns WHERE project=$1 AND id=$2", p, before).Scan(&edge)
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, missing
			}
			if err != nil {
				return nil, err
			}
		}
		return lookupWindow(ctx, tx, p, edge, q)
	})
}

// Share a bounded reader budget across opt-in history views. Keep request
// deadlines inclusive of queueing and leave room for primary Host traffic.
func (s *Server) historySnapshot(ctx context.Context, read func(context.Context, pgx.Tx) (object, error)) (object, error) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	select {
	case s.historySlots <- struct{}{}:
		defer func() { <-s.historySlots }()
	case <-ctx.Done():
		return nil, unavailable
	}
	var out object
	err := pgx.BeginTxFunc(ctx, s.db, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		result, err := read(ctx, tx)
		out = result
		return err
	})
	return out, err
}

// Window by immutable insertion order. Count bytes before crossing the
// database boundary. No search text is sent in SQL or bind parameters.
const lookupSQL = `
 SELECT id,ticket,session,seq,updated,title,charged,
    CASE WHEN NOT archived AND charged<=$4 THEN prompt ELSE '' END,
    CASE WHEN NOT archived AND charged<=$4 THEN answer ELSE '' END
 FROM (
    SELECT t.id,t.ticket,t.session,t.seq,t.updated,t.prompt,t.answer,s.title,s.archived,
      sum(CASE WHEN s.archived THEN 0 ELSE octet_length(t.prompt)+octet_length(t.answer) END)
        OVER (ORDER BY t.ticket DESC ROWS UNBOUNDED PRECEDING) AS charged
    FROM (
      SELECT project,id,ticket,session,seq,updated,prompt,answer FROM chat_turns
      WHERE project=$1 AND ticket<$2 ORDER BY ticket DESC LIMIT $3
    ) t JOIN chat_sessions s ON s.project=t.project AND s.id=t.session
 ) AS candidates ORDER BY ticket DESC`

type lookupHit struct {
	SessionID string `json:"sessionId"`
	Title     string `json:"title"`
	Seq       int    `json:"seq"`
	UpdatedAt int64  `json:"updatedAt"`
	Source    string `json:"source"`
	Snippet   string `json:"snippet"`
}

func lookupWindow(ctx context.Context, tx pgx.Tx, project string, edge int64, query string) (object, error) {
	// Probe the newest rows first so a common term does not fetch an entire
	// potential window. Keep both chunks in the same read-only snapshot.
	w := lookupScan{edge: edge, remaining: lookupBytes, match: newMatcher(query), items: make([]lookupHit, 0, lookupHits)}
	if err := w.batch(ctx, tx, project, 32); err != nil {
		return nil, err
	}
	if w.scanned == 32 {
		if err := w.batch(ctx, tx, project, lookupLimit+1-w.scanned); err != nil {
			return nil, err
		}
	}
	out := object{"items": w.items, "scanned": w.scanned}
	if w.more {
		out["before"] = string(w.last)
	}
	return out, nil
}

type lookupScan struct {
	edge, remaining int64
	match           literalMatcher
	items           []lookupHit
	last            []byte
	scanned         int
	more            bool
}

func (w *lookupScan) batch(ctx context.Context, tx pgx.Tx, project string, limit int) error {
	rows, err := tx.Query(ctx, lookupSQL, project, w.edge, limit, w.remaining)
	if err != nil {
		return err
	}
	defer rows.Close()
	var id, session, title, text, answer pgtype.DriverBytes
	var seq int
	var updated, charged, ticket int64
	budget := w.remaining
	for rows.Next() {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := rows.Scan(&id, &ticket, &session, &seq, &updated, &title, &charged, &text, &answer); err != nil {
			return err
		}
		if w.scanned == lookupLimit || len(w.items) == lookupHits || charged > budget {
			if w.scanned == 0 {
				return tooLarge
			}
			w.more = true
			break
		}
		w.scanned++
		w.remaining = budget - charged
		w.edge = ticket
		w.last = append(w.last[:0], id...)
		source := "text"
		snippet, found := w.match.excerpt(text)
		if !found {
			source = "answer"
			snippet, found = w.match.excerpt(answer)
		}
		if found {
			// DriverBytes expire on the next row. Copy only the small public projection.
			w.items = append(w.items, lookupHit{string(session), string(title), seq, updated, source, snippet})
		}
	}
	rows.Close()
	return rows.Err()
}

type literalMatcher struct {
	needle  []byte
	fold    bool
	scratch []byte
}

func asciiLower(b []byte) {
	for i, c := range b {
		if c >= 'A' && c <= 'Z' {
			b[i] = c + ('a' - 'A')
		}
	}
}
func newMatcher(query string) literalMatcher {
	needle := []byte(query)
	asciiLower(needle)
	return literalMatcher{needle: needle, fold: bytes.ContainsAny(needle, "abcdefghijklmnopqrstuvwxyz")}
}
func (m *literalMatcher) excerpt(text []byte) (string, bool) {
	if len(text) < len(m.needle) {
		return "", false
	}
	haystack := text
	if m.fold {
		m.scratch = append(m.scratch[:0], text...)
		asciiLower(m.scratch)
		haystack = m.scratch
	}
	start := bytes.Index(haystack, m.needle)
	if start < 0 {
		return "", false
	}
	end := start + len(m.needle)
	for i := 0; i < 40 && start > 0; i++ {
		_, n := utf8.DecodeLastRune(text[:start])
		start -= n
	}
	for i := 0; i < 40 && end < len(text); i++ {
		_, n := utf8.DecodeRune(text[end:])
		end += n
	}
	result := string(text[start:end])
	if start > 0 {
		result = "…" + result
	}
	if end < len(text) {
		result += "…"
	}
	return result, true
}
