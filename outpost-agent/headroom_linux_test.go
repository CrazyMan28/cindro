package main

import "testing"

func TestHeadroomUsesScarcerResource(t *testing.T) {
	memory := "MemTotal: 1000 kB\nMemAvailable: 600 kB\n"
	for _, tc := range []struct {
		load string
		want float64
	}{
		{"0.50 0.20 0.10", .6},
		{"3.00 0.20 0.10", .25},
		{"8.00 0.20 0.10", 0},
	} {
		if got, ok := headroomFromLinux(tc.load, memory, 4); !ok || got != tc.want {
			t.Errorf("headroom for %q = %v, %v, want %v", tc.load, got, ok, tc.want)
		}
	}
	if _, ok := headroomFromLinux("NaN", memory, 4); ok {
		t.Error("invalid measurements must remain unknown")
	}
}
