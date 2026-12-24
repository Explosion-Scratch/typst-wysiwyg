package main

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"log"
	"net/http"
	"os/exec"
	"runtime"
	"time"
)

//go:embed spellcheck.jxa.js
var spellScript string

const maxSpellWords = 4000

// Corrections take much longer to find than mistakes.
const maxSuggestWords = 50

type spellRequest struct {
	Words   []string `json:"words,omitempty"`
	Guess   string   `json:"guess,omitempty"`
	Suggest []string `json:"suggest,omitempty"`
	Learn   string   `json:"learn,omitempty"`
}

// handleSpell passes a request on to the macOS spell checker. The words go in
// as JSON on stdin, never as part of the script.
func (s *DesktopServer) handleSpell(w http.ResponseWriter, r *http.Request) {
	if !requireMethod(w, r, http.MethodPost) {
		return
	}
	var body spellRequest
	if err := decodeJSON(w, r, &body); err != nil {
		return
	}
	if len(body.Words) > maxSpellWords || len(body.Suggest) > maxSuggestWords {
		writeError(w, http.StatusBadRequest, "too_many_words", "Too many words in one spell check request.")
		return
	}
	if runtime.GOOS != "darwin" {
		writeError(w, http.StatusNotImplemented, "no_spell_checker", "Spell check needs macOS.")
		return
	}
	input, err := json.Marshal(body)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "spell_failed", "The spell checker failed.")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/bin/osascript", "-l", "JavaScript", "-e", spellScript)
	cmd.Stdin = bytes.NewReader(input)
	out, err := cmd.Output()
	if err != nil || !json.Valid(out) {
		log.Printf("spell check failed: %v", err)
		writeError(w, http.StatusBadGateway, "spell_failed", "The spell checker failed.")
		return
	}
	writeJSON(w, http.StatusOK, json.RawMessage(out))
}
