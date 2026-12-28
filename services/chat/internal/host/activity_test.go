package host

import (
	"testing"
)

const firstActivity = "/v1/me/activity/all/0"

func TestActivityPagesRespectMembershipBeforeCounting(t *testing.T) {
	a, b, _ := servers(t)
	if got := call(t, b, "VIEWER", firstActivity, nil, 200); jsonText(got) != `{"counts":{"active":0,"recent":0,"waiting":0},"items":[]}` {
		t.Fatal(got)
	}
	_, err := a.db.Exec(t.Context(), `INSERT INTO chat_sessions(project,id,title,agents,updated,paused,archived)
 SELECT 'VO',lpad(i::text,4,'0'),'t'||i,ARRAY['steward'],1,i=25,i=26 FROM generate_series(1,26) i;
 INSERT INTO chat_sessions(project,title,agents,updated) VALUES('XX','elsewhere',ARRAY['steward'],1)`)
	if err != nil {
		t.Fatal(err)
	}
	front := call(t, b, "VIEWER", firstActivity, nil, 200)
	items := front["items"].([]any)
	if jsonText(front["counts"]) != `{"active":0,"recent":24,"waiting":1}` || len(items) != 24 || len(items[0].(map[string]any)) != 7 ||
		items[0].(map[string]any)["title"] != "t25" || items[1].(map[string]any)["title"] != "t1" {
		t.Fatal("unexpected first page", front)
	}
	next := call(t, a, "ADMIN", "/v1/me/activity/all/1", nil, 200)["items"].([]any)
	if len(next) != 1 || next[0].(map[string]any)["title"] != "t24" {
		t.Fatal(next)
	}
	multi := call(t, b, "MEMBER", "/v1/me/activity/recent/1", nil, 200)["items"].([]any)
	if len(multi) != 1 || multi[0].(map[string]any)["title"] != "elsewhere" {
		t.Fatal(multi)
	}
	past := call(t, a, "VIEWER", "/v1/me/activity/active/999999", nil, 200)
	if len(past["items"].([]any)) != 0 || jsonText(past["counts"]) != jsonText(front["counts"]) {
		t.Fatal(past)
	}
	for _, tail := range []string{"all/-1", "all/00", "other/0", "all/1000000", "all/+2", "all/1?session=x"} {
		call(t, b, "MEMBER", "/v1/me/activity/"+tail, nil, 400)
	}
	call(t, a, "NODE", firstActivity, nil, 401)
	request(a, "MEMBER", firstActivity, ID(), nil).expect(t, 400)
}
