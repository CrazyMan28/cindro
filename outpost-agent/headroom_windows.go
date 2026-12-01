package main

import (
	"math"
	"sync"
	"syscall"
	"unsafe"
)

var (
	kernel32           = syscall.NewLazyDLL("kernel32.dll")
	getSystemTimes     = kernel32.NewProc("GetSystemTimes")
	globalMemoryStatus = kernel32.NewProc("GlobalMemoryStatusEx")
	cpuSample          struct {
		sync.Mutex
		total uint64
		idle  uint64
	}
)

type memoryStatusEx struct {
	size, load                             uint32
	total, available                       uint64
	pageTotal, pageAvailable               uint64
	virtualTotal, virtualAvailable, unused uint64
}

func counter(filetime syscall.Filetime) uint64 {
	return uint64(filetime.HighDateTime)<<32 | uint64(filetime.LowDateTime)
}

func hostHeadroom() (float64, bool) {
	status := memoryStatusEx{}
	status.size = uint32(unsafe.Sizeof(status))
	gotMemory, _, _ := globalMemoryStatus.Call(uintptr(unsafe.Pointer(&status)))
	var idle, kernel, user syscall.Filetime
	gotTimes, _, _ := getSystemTimes.Call(uintptr(unsafe.Pointer(&idle)),
		uintptr(unsafe.Pointer(&kernel)), uintptr(unsafe.Pointer(&user)))
	if gotMemory == 0 || gotTimes == 0 || status.total == 0 || status.available > status.total {
		return 0, false
	}

	cpuSample.Lock()
	previousTotal, previousIdle := cpuSample.total, cpuSample.idle
	cpuSample.total, cpuSample.idle = counter(kernel)+counter(user), counter(idle)
	total, idleTicks := cpuSample.total, cpuSample.idle
	cpuSample.Unlock()
	if previousTotal == 0 || total <= previousTotal || idleTicks < previousIdle {
		return 0, false
	}
	cpuRoom := math.Min(1, float64(idleTicks-previousIdle)/float64(total-previousTotal))
	return math.Min(cpuRoom, float64(status.available)/float64(status.total)), true
}
