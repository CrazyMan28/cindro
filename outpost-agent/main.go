package main

import (
	"context"
	"encoding/json"
	"log"
	"math/rand"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

type agentConfig struct {
	MachineID string `json:"machine_id"`
	Token     string `json:"token"`
	WsURL     string `json:"ws_url"`
	// E04.04: pairing alone grants nothing. Shell exec is OFF unless the user
	// turns it on locally on this machine (allow_exec: true in agent.json).
	AllowExec bool `json:"allow_exec"`
	// Screenshots of the real screen are on by default but can be switched off.
	DenyScreenshot bool `json:"deny_screenshot"`
}

const agentVersion = "0.2.0"

// heartbeatEvery is the ping period; the server marks the machine offline after
// three missed pings (E04.02).
const heartbeatEvery = 20 * time.Second

func (c agentConfig) caps() []string {
	caps := []string{}
	if !c.DenyScreenshot {
		caps = append(caps, "screenshot")
	}
	if c.AllowExec {
		caps = append(caps, "exec")
	}
	return caps
}

func configPath() string {
	if runtime.GOOS == "windows" {
		return filepath.Join(os.Getenv("APPDATA"), "outpost-agent", "agent.json")
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".config", "outpost-agent", "agent.json")
}

func loadConfig() (agentConfig, error) {
	var c agentConfig
	data, err := os.ReadFile(configPath())
	if err != nil {
		return c, err
	}
	return c, json.Unmarshal(data, &c)
}

type handlerFunc func(ctx context.Context, cfg agentConfig, msg map[string]any) map[string]any

// handlers is the typed, extensible dispatch table (E04.02): one entry per
// request type. Unknown types get an explicit "unsupported" reply.
var handlers = map[string]handlerFunc{
	"exec":       handleExec,
	"screenshot": handleScreenshot,
}

func handleExec(_ context.Context, cfg agentConfig, msg map[string]any) map[string]any {
	if !cfg.AllowExec {
		// E04.04: agent-side enforcement — the relay cannot override this.
		return map[string]any{"type": "exec_result", "ok": false, "exit_code": -1, "output": "",
			"error": "exec_not_lent: shell exec is off on this machine (allow_exec=false)"}
	}
	cmd, _ := msg["cmd"].(string)
	timeout, _ := msg["timeout"].(float64)
	shell, _ := msg["shell"].(string)
	ok, code, out, errStr := runShell(cmd, timeout, shell)
	return map[string]any{"type": "exec_result", "ok": ok, "exit_code": code, "output": out, "error": errStr}
}

func handleScreenshot(_ context.Context, cfg agentConfig, _ map[string]any) map[string]any {
	if cfg.DenyScreenshot {
		return map[string]any{"type": "screenshot_result", "ok": false,
			"error": "screenshot_not_lent: screenshots are off on this machine"}
	}
	b64, w, h, err := captureScreen()
	res := map[string]any{"type": "screenshot_result", "ok": err == nil, "image_base64": b64,
		"width": w, "height": h, "captured_at": time.Now().UnixMilli(), "error": ""}
	if err != nil {
		res["error"] = err.Error()
	}
	return res
}

// dispatch routes one request and always answers (with the same req_id).
func dispatch(ctx context.Context, cfg agentConfig, msg map[string]any) map[string]any {
	kind, _ := msg["type"].(string)
	h, ok := handlers[kind]
	var res map[string]any
	if !ok {
		res = map[string]any{"type": kind + "_result", "ok": false, "error": "unsupported: " + kind}
	} else {
		res = h(ctx, cfg, msg)
	}
	res["req_id"] = msg["req_id"]
	return res
}

func handle(ctx context.Context, c *websocket.Conn, cfg agentConfig, msg map[string]any) {
	if t, _ := msg["type"].(string); t == "pong" {
		return
	}
	_ = wsjson.Write(ctx, c, dispatch(ctx, cfg, msg))
}

func fleetTelemetry(frame map[string]any) map[string]any {
	if room, known := hostHeadroom(); known {
		frame["headroom"] = room
	}
	return frame
}

func helloFrame(cfg agentConfig) map[string]any {
	return fleetTelemetry(map[string]any{
		"type": "hello", "machine_id": cfg.MachineID, "os": runtime.GOOS, "arch": runtime.GOARCH,
		"version": agentVersion, "caps": cfg.caps(),
		"lend": map[string]any{"exec": cfg.AllowExec, "screenshot": !cfg.DenyScreenshot},
	})
}

func connectOnce(cfg agentConfig, onUp func()) error {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	c, _, err := websocket.Dial(ctx, cfg.WsURL+"?token="+cfg.Token, nil)
	if err != nil {
		return err
	}
	defer c.Close(websocket.StatusNormalClosure, "")
	c.SetReadLimit(64 * 1024 * 1024) // large screenshots
	if err := wsjson.Write(ctx, c, helloFrame(cfg)); err != nil {
		return err
	}
	onUp()
	// E04.02: periodic heartbeat so the server notices a sleeping/dead laptop.
	go func() {
		t := time.NewTicker(heartbeatEvery)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if err := wsjson.Write(ctx, c, fleetTelemetry(map[string]any{"type": "ping", "ts": time.Now().UnixMilli()})); err != nil {
					cancel()
					return
				}
			}
		}
	}()
	for {
		var msg map[string]any
		if err := wsjson.Read(ctx, c, &msg); err != nil {
			return err
		}
		go handle(ctx, c, cfg, msg)
	}
}

// backoff returns the delay before reconnect attempt n (1-based): exponential
// from 1 s, capped at 60 s, with up to 20% jitter so many agents don't stampede.
func backoff(n int) time.Duration {
	d := time.Second
	for i := 1; i < n && d < 60*time.Second; i++ {
		d *= 2
	}
	if d > 60*time.Second {
		d = 60 * time.Second
	}
	jitter := time.Duration(rand.Int63n(int64(d) / 5))
	return d + jitter
}

func main() {
	attempt := 0
	for {
		cfg, err := loadConfig()
		if err != nil {
			log.Printf("outpost-agent: failed to load config (%s): %v — retrying in 10s", configPath(), err)
			time.Sleep(10 * time.Second)
			continue
		}
		err = connectOnce(cfg, func() { attempt = 0 })
		attempt++
		wait := backoff(attempt)
		log.Printf("outpost-agent: connection lost: %v — reconnecting in %s", err, wait.Round(time.Millisecond))
		time.Sleep(wait)
	}
}
