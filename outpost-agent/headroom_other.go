//go:build !linux && !windows

package main

func hostHeadroom() (float64, bool) {
	return 0, false
}
