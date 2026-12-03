package main

import (
	"os"
	"os/exec"
	"syscall"
	"unsafe"
)

var (
	createJobObject      = kernel32.NewProc("CreateJobObjectW")
	assignProcessToJob   = kernel32.NewProc("AssignProcessToJobObject")
	setJobInformation    = kernel32.NewProc("SetInformationJobObject")
	terminateJobObject   = kernel32.NewProc("TerminateJobObject")
	thread32First        = kernel32.NewProc("Thread32First")
	thread32Next         = kernel32.NewProc("Thread32Next")
	openThread           = kernel32.NewProc("OpenThread")
	resumeThread         = kernel32.NewProc("ResumeThread")
	processIDToSessionID = kernel32.NewProc("ProcessIdToSessionId")
)

func interactiveWindowsSession() bool {
	var session uint32
	ok, _, _ := processIDToSessionID.Call(uintptr(os.Getpid()), uintptr(unsafe.Pointer(&session)))
	return ok != 0 && session != 0
}

type threadEntry struct {
	size, usage, threadID, ownerPID uint32
	basePriority, deltaPriority     int32
	flags                           uint32
}

func resumeInitialThread(pid uint32) error {
	const snapshotThreads = 4
	const threadSuspendResume = 2
	snapshot, err := syscall.CreateToolhelp32Snapshot(snapshotThreads, 0)
	if err != nil {
		return err
	}
	defer syscall.CloseHandle(snapshot)
	entry := threadEntry{size: uint32(unsafe.Sizeof(threadEntry{}))}
	for next := thread32First; ; next = thread32Next {
		ok, _, err := next.Call(uintptr(snapshot), uintptr(unsafe.Pointer(&entry)))
		if ok == 0 {
			return err
		}
		if entry.ownerPID != pid {
			continue
		}
		thread, _, err := openThread.Call(threadSuspendResume, 0, uintptr(entry.threadID))
		if thread == 0 {
			return err
		}
		defer syscall.CloseHandle(syscall.Handle(thread))
		if previous, _, err := resumeThread.Call(thread); uint32(previous) == ^uint32(0) {
			return err
		}
		return nil
	}
}

func runLocalCommand(cmd *exec.Cmd) error {
	const createSuspended = 4
	const processSetQuota = 0x100
	const processTerminate = 1
	const extendedLimitInformation = 9
	const killOnJobClose = 0x2000
	job, _, err := createJobObject.Call(0, 0)
	if job == 0 {
		return err
	}
	defer syscall.CloseHandle(syscall.Handle(job))
	// JOBOBJECT_EXTENDED_LIMIT_INFORMATION contains pointer-width fields. LimitFlags
	// is at offset 16 on both layouts. Closing the job also stops children left
	// by a normally exiting shell.
	var limits [36]uint32
	limits[4] = killOnJobClose
	size := uintptr(144)
	if unsafe.Sizeof(uintptr(0)) == 4 {
		size = 112
	}
	if ok, _, err := setJobInformation.Call(job, extendedLimitInformation, uintptr(unsafe.Pointer(&limits[0])), size); ok == 0 {
		return err
	}
	// Assign the suspended process before PowerShell can run any command code.
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: createSuspended}
	cmd.Cancel = func() error {
		terminateJobObject.Call(job, 1)
		// Also covers cancellation during setup, before job assignment.
		return cmd.Process.Kill()
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	pid := uint32(cmd.Process.Pid)
	process, err := syscall.OpenProcess(processSetQuota|processTerminate, false, pid)
	if err == nil {
		ok, _, assignErr := assignProcessToJob.Call(job, uintptr(process))
		syscall.CloseHandle(process)
		if ok == 0 {
			err = assignErr
		} else {
			err = resumeInitialThread(pid)
		}
	}
	if err != nil {
		_ = cmd.Cancel()
		_ = cmd.Wait()
		return err
	}
	return cmd.Wait()
}
