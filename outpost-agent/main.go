package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log"
	"math/rand"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"sync"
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
	// Capturing an actual screen requires a local opt-in.
	AllowScreenshot bool `json:"allow_screenshot"`
	DenyScreenshot  bool `json:"deny_screenshot"`
}

const agentVersion = "0.3.0"
const configRefresh = time.Second
const maxActiveRequests = 8

// heartbeatEvery is the ping period; the server marks the machine offline after
// three missed pings (E04.02).
const heartbeatEvery = 20 * time.Second

func (c agentConfig) caps() []string {
	caps := []string{}
	if c.screenshotAllowed() && screenshotAvailable() {
		caps = append(caps, "screenshot")
	}
	shell := "sh"
	if runtime.GOOS == "windows" {
		shell = "powershell"
	}
	if _, err := exec.LookPath(shell); c.AllowExec && err == nil {
		caps = append(caps, "exec")
	}
	return caps
}

func (c agentConfig) screenshotAllowed() bool {
	return c.AllowScreenshot && !c.DenyScreenshot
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
	// Windows PowerShell 5 writes a UTF-8 BOM when installing the agent.
	if err := json.Unmarshal(bytes.TrimPrefix(data, []byte("\xef\xbb\xbf")), &c); err != nil {
		return c, err
	}
	if c.MachineID == "" || c.Token == "" || c.WsURL == "" {
		return c, errors.New("machine_id, token and ws_url are required")
	}
	return c, nil
}

type handlerFunc func(ctx context.Context, cfg agentConfig, msg map[string]any) map[string]any

// handlers is the typed, extensible dispatch table (E04.02): one entry per
// request type. Unknown types get an explicit "unsupported" reply.
var handlers = map[string]handlerFunc{
	"exec":       handleExec,
	"screenshot": handleScreenshot,
}

func handleExec(ctx context.Context, cfg agentConfig, msg map[string]any) map[string]any {
	if !cfg.AllowExec {
		// E04.04: agent-side enforcement — the relay cannot override this.
		return map[string]any{"type": "exec_result", "ok": false, "exit_code": -1, "output": "",
			"error": "exec_not_lent: shell exec is off on this machine (allow_exec=false)"}
	}
	cmd, _ := msg["cmd"].(string)
	timeout, _ := msg["timeout"].(float64)
	shell, _ := msg["shell"].(string)
	ok, code, out, errStr := runShell(ctx, cmd, timeout, shell)
	return map[string]any{"type": "exec_result", "ok": ok, "exit_code": code, "output": out, "error": errStr}
}

func handleScreenshot(ctx context.Context, cfg agentConfig, _ map[string]any) map[string]any {
	if !cfg.screenshotAllowed() {
		return map[string]any{"type": "screenshot_result", "ok": false,
			"error": "screenshot_not_lent: screenshots are off on this machine"}
	}
	ctx, cancel := context.WithTimeout(ctx, 40*time.Second)
	defer cancel()
	b64, w, h, err := captureScreen(ctx)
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
		"lend": map[string]any{"exec": cfg.AllowExec, "screenshot": cfg.screenshotAllowed(),
			"screenshot_opt_in": cfg.screenshotAllowed()},
	})
}

func connectOnce(cfg agentConfig, readConfig func() (agentConfig, error), onUp func()) error {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	endpoint, err := url.Parse(cfg.WsURL)
	if err != nil || (endpoint.Scheme != "ws" && endpoint.Scheme != "wss") || endpoint.Host == "" {
		return errors.New("invalid Outpost WebSocket URL")
	}
	headers := http.Header{"Authorization": {"Bearer " + cfg.Token}}
	c, _, err := websocket.Dial(ctx, endpoint.String(), &websocket.DialOptions{HTTPHeader: headers})
	if err != nil {
		// Transport errors may include the target URL.
		return errors.New("could not connect to Outpost relay")
	}
	defer c.CloseNow()
	c.SetReadLimit(64 * 1024 * 1024) // large screenshots
	hello := helloFrame(cfg)
	negotiated := hello["caps"].([]string)
	if err := wsjson.Write(ctx, c, hello); err != nil {
		return err
	}
	onUp()
	// A local edit revokes the old connection and its work, then the same
	// process reconnects with the new allow-list.
	currentConfig := func() bool {
		next, err := readConfig()
		return err == nil && next == cfg
	}
	go func() {
		heartbeat := time.NewTicker(heartbeatEvery)
		defer heartbeat.Stop()
		refresh := time.NewTicker(configRefresh)
		defer refresh.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-refresh.C:
				if !currentConfig() || !slices.Equal(negotiated, cfg.caps()) {
					cancel()
					return
				}
			case <-heartbeat.C:
				if err := wsjson.Write(ctx, c, fleetTelemetry(map[string]any{"type": "ping", "ts": time.Now().UnixMilli()})); err != nil {
					cancel()
					return
				}
			}
		}
	}()
	active := make(map[string]context.CancelFunc)
	var activeLock sync.Mutex
	for {
		var msg map[string]any
		if err := wsjson.Read(ctx, c, &msg); err != nil {
			return err
		}
		kind, _ := msg["type"].(string)
		id, _ := msg["req_id"].(string)
		if kind == "pong" || id == "" {
			continue
		}
		activeLock.Lock()
		stop, exists := active[id]
		if kind == "cancel" {
			activeLock.Unlock()
			if exists {
				stop()
			}
			continue
		}
		if exists {
			activeLock.Unlock()
			continue
		}
		if !currentConfig() {
			activeLock.Unlock()
			return errors.New("local Outpost permissions changed")
		}
		if len(active) >= maxActiveRequests {
			activeLock.Unlock()
			res := map[string]any{"type": kind + "_result", "req_id": id, "ok": false,
				"error": "agent_busy"}
			if err := wsjson.Write(ctx, c, res); err != nil {
				return err
			}
			continue
		}
		request, stop := context.WithCancel(ctx)
		active[id] = stop
		activeLock.Unlock()
		go func() {
			defer func() {
				stop()
				activeLock.Lock()
				delete(active, id)
				activeLock.Unlock()
			}()
			if request.Err() != nil || !currentConfig() {
				return
			}
			response := dispatch(request, cfg, msg)
			if request.Err() == nil && currentConfig() {
				_ = wsjson.Write(ctx, c, response)
			}
		}()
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
		err = connectOnce(cfg, loadConfig, func() { attempt = 0 })
		attempt++
		wait := backoff(attempt)
		log.Printf("outpost-agent: connection lost: %v — reconnecting in %s", err, wait.Round(time.Millisecond))
		time.Sleep(wait)
	}
}
