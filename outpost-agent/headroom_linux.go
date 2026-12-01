package main

import (
	"math"
	"os"
	"runtime"
	"strconv"
	"strings"
)

func headroomFromLinux(loadavg, meminfo string, cpus int) (float64, bool) {
	loadFields := strings.Fields(loadavg)
	if len(loadFields) == 0 || cpus < 1 {
		return 0, false
	}
	load, err := strconv.ParseFloat(loadFields[0], 64)
	if err != nil || math.IsNaN(load) || math.IsInf(load, 0) || load < 0 {
		return 0, false
	}
	var total, available uint64
	for _, line := range strings.Split(meminfo, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		switch fields[0] {
		case "MemTotal:":
			total, _ = strconv.ParseUint(fields[1], 10, 64)
		case "MemAvailable:":
			available, _ = strconv.ParseUint(fields[1], 10, 64)
		}
	}
	if total == 0 || available > total {
		return 0, false
	}
	cpuRoom := math.Max(0, 1-load/float64(cpus))
	return math.Min(cpuRoom, float64(available)/float64(total)), true
}

func hostHeadroom() (float64, bool) {
	load, loadErr := os.ReadFile("/proc/loadavg")
	memory, memoryErr := os.ReadFile("/proc/meminfo")
	if loadErr != nil || memoryErr != nil {
		return 0, false
	}
	return headroomFromLinux(string(load), string(memory), runtime.GOMAXPROCS(0))
}
