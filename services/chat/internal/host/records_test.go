package host

import (
	"maps"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

const recordList = base + "resources/records/plans-1_x"

func recordBody(id, previous, value string) object {
	return object{"type": "record.save", "collection": "plans-1_x", "id": id, "previous": previous, "value": value}
}

func TestRecordMigrationPreservesV1Sessions(t *testing.T) {
	dsn := isolated(t)
	ctx := t.Context()
	legacy, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	_, err = legacy.Exec(ctx, schema+`
 CREATE TABLE chat_migrations(version int PRIMARY KEY);
 INSERT INTO chat_migrations VALUES(1);
 INSERT INTO chat_projects(project) VALUES('VO');
 INSERT INTO chat_sessions(project,title,agents,updated) VALUES('VO','old',ARRAY['steward'],1)`)
	_ = legacy.Close(ctx)
	if err != nil {
		t.Fatal(err)
	}
	file, web := configure(t)
	h, err := Open(ctx, dsn, file, web, origin)
	if err != nil {
		t.Fatal(err)
	}
	defer h.Close()
	if call(t, h, "MEMBER", base+"space", nil, 200)["sessions"].([]any)[0].(object)["title"] != "old" ||
		jsonText(call(t, h, "VIEWER", recordList, nil, 200)) != `{"items":[]}` {
		t.Fatal("v1 data lost or records not installed")
	}
	command(t, h, recordBody(ID(), "", "created after migration"))
}

func TestRecordsAcrossReplicasAndReplays(t *testing.T) {
	a, b, reboot := servers(t)
	id, key := ID(), ID()
	const value = "  工单\n{\"text\":\"<tag>\"}  "
	body := recordBody(id, "", value)
	call(t, a, "NODE", recordList, nil, 401)
	call(t, a, "OTHER", recordList, nil, 403)
	call(t, a, "VIEWER", commands, body, 403)
	call(t, a, "NODE", commands, body, 401)
	call(t, a, "OTHER", commands, body, 403)
	first := request(a, "MEMBER", commands, key, body).expect(t, 200)
	rev := first["id"].(string)
	if !recordUUID(rev) || id == rev || len(first) != 1 {
		t.Fatal("wrong receipt")
	}
	view := call(t, b, "VIEWER", recordList, nil, 200)
	row := view["items"].([]any)[0].(object)
	updated := row["updatedAt"].(float64)
	if len(row) != 4 || row["id"] != id || row["revision"] != rev || row["value"] != value || updated <= 0 || updated > float64(time.Now().Add(time.Minute).UnixMilli()) {
		t.Fatal("unexpected record projection")
	}
	if jsonText(call(t, a, "MEMBER", "/v1/projects/XX/resources/records/plans-1_x", nil, 200)) != `{"items":[]}` {
		t.Fatal("record leaked to another project")
	}
	other := recordBody(id, "", "other collection")
	other["collection"] = "notes"
	command(t, b, other)
	request(b, "MEMBER", commands, key, " "+jsonText(body)).expect(t, 409)
	call(t, a, "ADMIN", commands, body, 409)
	latest := command(t, b, recordBody(id, rev, "edited"))
	h := reboot()
	if latest == rev || request(h, "MEMBER", commands, key, body).expect(t, 200)["id"] != rev {
		t.Fatal("revision or original receipt lost on restart")
	}
	call(t, h, "MEMBER", commands, recordBody(id, rev, "stale"), 409)
	call(t, h, "MEMBER", commands, recordBody(ID(), rev, "absent"), 409)
	items := call(t, h, "VIEWER", recordList, nil, 200)["items"].([]any)
	if len(items) != 1 || items[0].(object)["revision"] != latest || items[0].(object)["value"] != "edited" {
		t.Fatal("stale or unrelated write replaced the record")
	}
}

func TestRecordStrictFieldsAndUTF8Bytes(t *testing.T) {
	a, _, _ := servers(t)
	valid := recordBody(ID(), "", "test")
	for k := range valid {
		f := maps.Clone(valid)
		delete(f, k)
		call(t, a, "MEMBER", commands, f, 400)
	}
	for k, invalidValues := range map[string][]any{
		"unknown":    {"x"},
		"previous":   {false, nil, 0, object{}, "invalid", "aaaaaaaa-1111-2222-3333-44444444444A"},
		"id":         {"AAAAAAAA-1111-2222-3333-444444444444", "a"},
		"value":      {object{}, " \t\n　", "a\x00b"},
		"collection": {"中文", ""},
	} {
		for _, v := range invalidValues {
			f := maps.Clone(valid)
			f[k] = v
			call(t, a, "MEMBER", commands, f, 400)
		}
	}
	for _, name := range []string{"-a", "9a", "A", "a.b", strings.Repeat("a", 33)} {
		f := maps.Clone(valid)
		f["collection"] = name
		call(t, a, "MEMBER", commands, f, 400)
		call(t, a, "MEMBER", base+"resources/records/"+name, nil, 400)
	}
	call(t, a, "MEMBER", commands, strings.Replace(jsonText(valid), "{", `{"previous":"",`, 1), 400)
	call(t, a, "MEMBER", recordList+"?extra=1", nil, 400)
	if jsonText(call(t, a, "MEMBER", recordList, nil, 200)) != `{"items":[]}` {
		t.Fatal("invalid attempts changed records")
	}
	limit := strings.Repeat("工", 8192)
	call(t, a, "ADMIN", commands, recordBody(ID(), "", limit+"x"), 413)
	f := recordBody(ID(), "", limit)
	f["collection"] = strings.Repeat("a", 32)
	command(t, a, f)
}

func concurrentRecords(a, b *Server, keys [2]string, bodies [2]object) [2]response {
	var wg sync.WaitGroup
	start := make(chan struct{})
	var results [2]response
	for i, s := range []*Server{a, b} {
		wg.Go(func() {
			<-start
			results[i] = request(s, "MEMBER", commands, keys[i], bodies[i])
		})
	}
	close(start)
	wg.Wait()
	return results
}

func TestRecordConcurrentWriters(t *testing.T) {
	a, b, _ := servers(t)
	id, key := ID(), ID()
	create := recordBody(id, "", "base")
	created := concurrentRecords(a, b, [2]string{key, key}, [2]object{create, create})
	rev := created[0].expect(t, 200)["id"].(string)
	if created[1].expect(t, 200)["id"] != rev {
		t.Fatal("concurrent retry lost its receipt")
	}
	values := [2]string{"one", "two"}
	results := concurrentRecords(a, b, [2]string{ID(), ID()}, [2]object{recordBody(id, rev, values[0]), recordBody(id, rev, values[1])})
	won := 0
	if results[1].status == 200 {
		won = 1
	}
	revision := results[won].expect(t, 200)["id"]
	results[1-won].expect(t, 409)
	item := call(t, b, "VIEWER", recordList, nil, 200)["items"].([]any)[0].(object)
	if item["value"] != values[won] || item["revision"] != revision {
		t.Fatal("lost winning write")
	}
}

func TestRecordCapacityAndOrder(t *testing.T) {
	a, b, _ := servers(t)
	// Leave one row and 8192 bytes available across all collections.
	_, err := a.db.Exec(t.Context(), `INSERT INTO chat_project_records(project,collection,id,revision,updated,value)
 SELECT 'VO','other',gen_random_uuid(),gen_random_uuid(),i%2,repeat('x',8192)
 FROM generate_series(1,511) AS i`)
	if err != nil {
		t.Fatal(err)
	}
	items := call(t, b, "MEMBER", base+"resources/records/other", nil, 200)["items"].([]any)
	if len(items) != 511 {
		t.Fatal("unexpected collection length")
	}
	for i := 1; i < len(items); i++ {
		x, y := items[i-1].(object), items[i].(object)
		if x["updatedAt"].(float64) < y["updatedAt"].(float64) || x["updatedAt"] == y["updatedAt"] && x["id"].(string) >= y["id"].(string) {
			t.Fatal("unordered data")
		}
	}
	large := strings.Repeat("中", 2731)
	if call(t, b, "MEMBER", commands, recordBody(ID(), "", large), 413)["code"] != "too_large" {
		t.Fatal("wrong capacity error")
	}
	create := func() object { return recordBody(ID(), "", strings.Repeat("x", 8192)) }
	results := concurrentRecords(a, b, [2]string{ID(), ID()}, [2]object{create(), create()})
	if results[1].status == 200 {
		results[0], results[1] = results[1], results[0]
	}
	rev := results[0].expect(t, 200)["id"].(string)
	results[1].expect(t, 413)
	saved := call(t, b, "MEMBER", recordList, nil, 200)["items"].([]any)
	if len(saved) != 1 {
		t.Fatal("concurrent writes exceeded quota")
	}
	id := saved[0].(object)["id"].(string)
	call(t, b, "MEMBER", commands, recordBody(id, rev, large), 413)
	command(t, a, recordBody(id, rev, "small"))
	call(t, b, "MEMBER", commands, recordBody(ID(), "", "overflow"), 413)
	call(t, b, "MEMBER", "/v1/projects/XX/commands", recordBody(id, "", "separate"), 200)
	if call(t, a, "VIEWER", recordList, nil, 200)["items"].([]any)[0].(object)["value"] != "small" {
		t.Fatal("project quota corrupted prior value")
	}
}
