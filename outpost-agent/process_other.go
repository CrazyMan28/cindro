//go:build !linux && !windows

package main

import "os/exec"

func runLocalCommand(cmd *exec.Cmd) error {
	return cmd.Run()
}
