package main

import (
	"context"
	"strings"
	"testing"
	"time"
)

// E04.04: pairing alone grants nothing — exec is refused unless allow_exec.
func TestExecOffByDefault(t *testing.T) {
	res := dispatch(context.Background(), agentConfig{}, map[string]any{"type": "exec", "cmd": "echo hi", "req_id": "r1"})
	if res["ok"] != false || !strings.HasPrefix(res["error"].(string), "exec_not_lent") || res["req_id"] != "r1" {
		t.Fatalf("exec must be refused by default: %v", res)
	}
	on := dispatch(context.Background(), agentConfig{AllowExec: true}, map[string]any{"type": "exec", "cmd": "echo hi", "req_id": "r2"})
	if on["ok"] != true || !strings.Contains(on["output"].(string), "hi") {
		t.Fatalf("exec with allow_exec should run: %v", on)
	}
}

// E04.02: hello advertises capabilities + lend + version.
func TestHelloAdvertisesCaps(t *testing.T) {
	h := helloFrame(agentConfig{MachineID: "m1"})
	caps := h["caps"].([]string)
	if len(caps) != 0 || h["version"] != agentVersion {
		t.Fatalf("default caps should be empty: %v", h)
	}
	h = helloFrame(agentConfig{AllowExec: true, DenyScreenshot: true})
	caps = h["caps"].([]string)
	if len(caps) != 1 || caps[0] != "exec" {
		t.Fatalf("caps follow the local lend switches: %v", caps)
	}
}

func TestRealScreenRequiresLocalOptIn(t *testing.T) {
	for _, cfg := range []agentConfig{{}, {AllowScreenshot: true, DenyScreenshot: true}} {
		res := dispatch(context.Background(), cfg, map[string]any{"type": "screenshot"})
		if res["ok"] != false || !strings.HasPrefix(res["error"].(string), "screenshot_not_lent") {
			t.Fatalf("real-screen capture must be refused without an active opt-in: %v", res)
		}
	}
}

func TestUnknownTypeAnswered(t *testing.T) {
	res := dispatch(context.Background(), agentConfig{}, map[string]any{"type": "frobnicate", "req_id": "x"})
	if res["ok"] != false || res["req_id"] != "x" {
		t.Fatalf("unknown request types get an explicit refusal: %v", res)
	}
}

func TestBackoffExponentialAndCapped(t *testing.T) {
	if b := backoff(1); b < time.Second || b > 1200*time.Millisecond {
		t.Fatalf("attempt 1: %v", b)
	}
	if b := backoff(3); b < 4*time.Second || b > 4800*time.Millisecond {
		t.Fatalf("attempt 3: %v", b)
	}
	if b := backoff(20); b < 60*time.Second || b > 72*time.Second {
		t.Fatalf("capped at 60s (+jitter): %v", b)
	}
}
