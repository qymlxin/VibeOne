package api

import (
	"encoding/json"
	"testing"
)

func TestReleaseAndBacklogPages(t *testing.T) {
	nodes, pool := serverPair(t)
	_, err := pool.Exec(t.Context(), `INSERT INTO vo_requirements(project,id,body) SELECT 'VO',item->>'id',item FROM jsonb_array_elements('[
 {"id":"VO-1","stage":"done","owner":"PM","priority":1,"updatedAt":"2023","releases":[{"state":"accepted","environment":"prod","artifact":"v1"}]},
 {"id":"VO-2","stage":"development","owner":"PM","priority":2,"updatedAt":"2024","releases":[{"state":"rolledBack"}],"tasks":[{"id":"1","owner":"PM","status":"doing"},{"id":"2","owner":"PM","status":"todo","dependencies":["1"]},{"id":"3","owner":"PM","status":"todo","dependencies":[]}]},
 {"id":"VO-3","stage":"design","owner":"viewer","priority":1,"updatedAt":"2022","releases":[]}
 ]'::jsonb) item`)
	if err != nil {
		t.Fatal(err)
	}
	type row struct {
		ID, OwnerName, UpdatedAt string
		Release                  struct{ Artifact string }
		Assignment               struct{ Open, Doing, Ready int }
	}
	read := func(path string) []row {
		t.Helper()
		r := call(nodes[1], "GET", basePath+path, "", "VO_PM", "")
		var page struct {
			Items []row
			Total int
		}
		if r.Code != 200 || json.Unmarshal(r.Body.Bytes(), &page) != nil || page.Total != len(page.Items) {
			t.Fatal(r.Code, r.Body)
		}
		return page.Items
	}
	if a := read("/queue?kind=requirement&scope=releases"); len(a) != 2 || a[1].Release.Artifact != "v1" {
		t.Fatal(a)
	}
	if a := read("/queue?kind=requirement&scope=mine"); len(a) != 1 || a[0].Assignment.Open != 3 || a[0].Assignment.Doing != 1 || a[0].Assignment.Ready != 1 {
		t.Fatal(a)
	}
	if a := read("/iterations/backlog"); len(a) != 2 || a[0].OwnerName != "Viewer" || a[0].UpdatedAt != "" {
		t.Fatal(a)
	}
}
