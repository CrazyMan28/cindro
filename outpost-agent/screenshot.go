package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"image/png"
	"io"
	"os"
	"os/exec"
	"runtime"
	"strings"
)

// The exact CopyFromScreen capture proven in windows/testlab/screenshot.ps1.
const winShotPS = `Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$vs  = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap $vs.Width, $vs.Height
$g   = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($vs.Location, [System.Drawing.Point]::Empty, $vs.Size)
$bmp.Save('%s', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()`

// Select only tools for the active display protocol. XWayland's root window
// is not the real Wayland screen.
var x11ShotTools = [][]string{
	{"scrot", "-o", "%s"},
	{"import", "-window", "root", "%s"},
}

const maxScreenshotBytes = 24 << 20

func pngDims(data []byte) (int, int, error) {
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return 0, 0, err
	}
	return cfg.Width, cfg.Height, nil
}

// chooseLinuxTool returns the first tool whose binary is on PATH, or "".
func chooseLinuxTool(lookup func(string) (string, error), wayland, x11 bool) []string {
	if wayland {
		if _, err := lookup("grim"); err == nil {
			return []string{"grim", "%s"}
		}
		return nil
	}
	if !x11 {
		return nil
	}
	for _, t := range x11ShotTools {
		if _, err := lookup(t[0]); err == nil {
			return t
		}
	}
	return nil
}

func screenshotAvailable() bool {
	if runtime.GOOS == "windows" {
		_, err := exec.LookPath("powershell")
		return err == nil && interactiveWindowsSession()
	}
	return screenshotCommand() != nil
}

func screenshotCommand() []string {
	wayland := os.Getenv("WAYLAND_DISPLAY") != ""
	if !wayland && os.Getenv("XDG_SESSION_TYPE") == "wayland" {
		return nil
	}
	return chooseLinuxTool(exec.LookPath, wayland, os.Getenv("DISPLAY") != "")
}

func captureToFile(ctx context.Context, path string) error {
	if runtime.GOOS == "windows" {
		if !interactiveWindowsSession() {
			return errors.New("no interactive Windows session")
		}
		return runLocalCommand(exec.CommandContext(ctx, "powershell", "-NoProfile", "-NonInteractive",
			"-Command", fmt.Sprintf(winShotPS, strings.ReplaceAll(path, "'", "''"))))
	}
	tool := screenshotCommand()
	if tool == nil {
		return errors.New("no screenshot tool found (install grim, scrot, or imagemagick)")
	}
	args := make([]string, len(tool))
	for i, a := range tool {
		if a == "%s" {
			args[i] = path
		} else {
			args[i] = a
		}
	}
	return runLocalCommand(exec.CommandContext(ctx, args[0], args[1:]...))
}

// captureScreen returns base64 PNG + dimensions.
func captureScreen(ctx context.Context) (string, int, int, error) {
	f, err := os.CreateTemp(os.TempDir(), "outpost-shot-*.png")
	if err != nil {
		return "", 0, 0, err
	}
	path := f.Name()
	f.Close() // capture commands need a path, not an open handle
	defer os.Remove(path)
	if err := captureToFile(ctx, path); err != nil {
		return "", 0, 0, err
	}
	file, err := os.Open(path)
	if err != nil {
		return "", 0, 0, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, maxScreenshotBytes+1))
	if err != nil {
		return "", 0, 0, err
	}
	if len(data) > maxScreenshotBytes {
		return "", 0, 0, errors.New("screenshot exceeds size limit")
	}
	w, h, err := pngDims(data)
	if err != nil {
		return "", 0, 0, fmt.Errorf("invalid screenshot PNG: %w", err)
	}
	return base64.StdEncoding.EncodeToString(data), w, h, nil
}
