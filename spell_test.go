package main

import (
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"testing"
)

func TestSpellHandler(t *testing.T) {
	server := &DesktopServer{}
	post := func(body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		server.handleSpell(rec, httptest.NewRequest(http.MethodPost, "/api/spell", strings.NewReader(body)))
		return rec
	}

	if rec := post("{"); rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid JSON: got %d", rec.Code)
	}
	many := `{"words":["a"` + strings.Repeat(`,"a"`, maxSpellWords) + `]}`
	if rec := post(many); rec.Code != http.StatusBadRequest {
		t.Fatalf("too many words: got %d", rec.Code)
	}

	rec := post(`{"words":["hello","recieve"],"guess":"recieve","suggest":["teh"]}`)
	if runtime.GOOS != "darwin" {
		if rec.Code != http.StatusNotImplemented {
			t.Fatalf("got %d", rec.Code)
		}
		return
	}
	if body := rec.Body.String(); rec.Code != http.StatusOK || !strings.Contains(body, `"misspelled":["recieve"]`) || !strings.Contains(body, `"receive"`) || !strings.Contains(body, `"suggestions":{"teh":["`) {
		t.Fatalf("got %d %s", rec.Code, body)
	}
}
