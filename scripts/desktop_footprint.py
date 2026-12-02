#!/usr/bin/env python3
"""Read-only CPU and memory sampling for one running Linux bot desktop."""

import argparse
import dataclasses
import json
import os
import platform
import statistics
import time
from pathlib import Path

PROC = Path("/proc")
CGROUP = Path("/sys/fs/cgroup")


@dataclasses.dataclass(frozen=True)
class Process:
    parent: int
    start_ticks: int
    cpu_ticks: int
    rss_bytes: int


def process_stat(pid: int) -> Process:
    # comm in /proc/<pid>/stat can contain spaces and parentheses.
    _, fields = (PROC / str(pid) / "stat").read_text().rsplit(")", 1)
    row = fields.split()
    return Process(int(row[1]), int(row[19]), int(row[11]) + int(row[12]),
                   int(row[21]) * os.sysconf("SC_PAGE_SIZE"))


def scope_marker(pid: int) -> bytes | None:
    try:
        items = (PROC / str(pid) / "environ").read_bytes().split(b"\0")
    except OSError:
        return None
    markers = [item for item in items if item.startswith(b"CINDRO_DESKTOP_SCOPE=")]
    return markers[0] if len(markers) == 1 else None


def desktop_processes(roots: set[int], marker: bytes | None, owner: int) -> dict[int, Process]:
    processes = {}
    selected = set(roots)
    by_parent = {}
    for entry in PROC.iterdir():
        if not entry.name.isdecimal():
            continue
        pid = int(entry.name)
        try:
            if entry.stat().st_uid != owner:
                continue
            stat = process_stat(pid)
        except (OSError, ValueError, IndexError):
            continue  # process may have exited while building the snapshot
        processes[pid] = stat
        by_parent.setdefault(stat.parent, []).append(pid)
        if marker and scope_marker(pid) == marker:
            selected.add(pid)
    frontier = list(selected)
    while frontier:
        for child in by_parent.get(frontier.pop(), ()):
            if child not in selected:
                selected.add(child)
                frontier.append(child)
    return {pid: processes[pid] for pid in selected if pid in processes}


def proportional_set_bytes(pid: int) -> int | None:
    try:
        with (PROC / str(pid) / "smaps_rollup").open() as stat:
            for line in stat:
                if line.startswith("Pss:"):
                    return int(line.split()[1]) * 1024
    except (OSError, ValueError):
        pass
    return None


def cgroup_path(pid: int) -> Path | None:
    """Resolve the unified hierarchy without trusting traversal in proc text."""
    for line in (PROC / str(pid) / "cgroup").read_text().splitlines():
        if line.startswith("0::/"):
            relative = Path(line[4:])
            if ".." in relative.parts:
                raise ValueError("Invalid unified cgroup path")
            return CGROUP / relative
    return None


def scope_for(roots: set[int], explicit: Path | None = None) -> Path | None:
    groups = {cgroup_path(pid) for pid in roots}
    if explicit is None:
        if len(groups) != 1:
            return None
        scope = groups.pop()
        # Never mistake the entire service/container for this desktop. Core
        # names its dedicated scopes desktop-<runtime identity>.
        return scope if scope and scope.name.startswith("desktop-") else None
    scope = explicit.resolve()
    hierarchy = CGROUP.resolve()
    if scope == hierarchy or not scope.is_relative_to(hierarchy):
        raise ValueError("--cgroup must select a desktop below /sys/fs/cgroup")
    if any(group is None or not group.resolve().is_relative_to(scope) for group in groups):
        raise ValueError("Every desktop root PID must belong to the selected cgroup")
    return scope


def read_integer(path: Path) -> int | None:
    try:
        return int(path.read_text().strip())
    except (OSError, ValueError):
        return None


def cgroup_sample(scope: Path) -> dict:
    stats = dict(line.split() for line in (scope / "cpu.stat").read_text().splitlines())
    return {
        "cpu_usec": int(stats["usage_usec"]),
        "memory_bytes": read_integer(scope / "memory.current"),
        "memory_peak_bytes": read_integer(scope / "memory.peak"),
        "processes_and_threads": read_integer(scope / "pids.current"),
        "throttled_usec": int(stats.get("throttled_usec", 0)),
    }


def execution_limits(scope: Path) -> dict:
    """Include ancestor limits: affinity alone can overstate available CPUs."""
    quotas, memory_limits = [], []
    current = scope
    while current.is_relative_to(CGROUP):
        try:
            quota, period = (current / "cpu.max").read_text().split()
            if quota != "max":
                quotas.append(int(quota) / int(period))
        except (OSError, ValueError, ZeroDivisionError):
            pass
        memory = read_integer(current / "memory.max")
        if memory is not None:
            memory_limits.append(memory)
        if current == CGROUP:
            break
        current = current.parent
    return {"cpu_quota_cores": min(quotas) if quotas else None,
            "memory_limit_mib": min(memory_limits) / 1024 ** 2 if memory_limits else None}


def collect(sway: int, engine: list[int], browser: list[int], phase: str, seconds: float,
            interval: float, cgroup: Path | None = None) -> dict:
    roots = {sway, *engine, *browser}
    owner = (PROC / str(sway)).stat().st_uid
    if any((PROC / str(pid)).stat().st_uid != owner for pid in roots):
        raise ValueError("All desktop PIDs must belong to the same user")
    identities = {pid: process_stat(pid).start_ticks for pid in roots}
    scope = scope_for(roots, cgroup)
    marker = scope_marker(sway)
    if not marker and not browser:
        raise ValueError("Supply --browser-pid if the compositor has no desktop scope marker")
    hz = os.sysconf("SC_CLK_TCK")
    rss_totals, pss_totals, core_usage, process_counts = [], [], [], []
    memory_totals, task_counts = [], []
    first_cgroup = last_cgroup = final_cgroup = None
    missing_pss_samples = 0
    last = {}
    start = previous_sample_at = time.monotonic()
    finish = start + seconds
    while True:
        current = desktop_processes(roots, marker, owner)
        sampled_at = time.monotonic()
        if any(pid not in current or current[pid].start_ticks != identity
               for pid, identity in identities.items()):
            raise ValueError("The selected desktop or an engine exited during sampling")
        final_cgroup = cgroup_sample(scope) if scope else None
        if final_cgroup:
            if first_cgroup is None:
                first_cgroup = final_cgroup
            if final_cgroup["memory_bytes"] is not None:
                memory_totals.append(final_cgroup["memory_bytes"])
            if final_cgroup["processes_and_threads"] is not None:
                task_counts.append(final_cgroup["processes_and_threads"])
        if last_cgroup and sampled_at > previous_sample_at:
            # Kernel counters retain CPU consumed by already-exited descendants.
            core_usage.append(max(0, final_cgroup["cpu_usec"] - last_cgroup["cpu_usec"]) /
                              1_000_000 / (sampled_at - previous_sample_at))
        elif last and sampled_at > previous_sample_at:
            ticks = sum(max(0, proc.cpu_ticks - last[pid].cpu_ticks)
                        for pid, proc in current.items()
                        if pid in last and last[pid].start_ticks == proc.start_ticks)
            core_usage.append(ticks / hz / (sampled_at - previous_sample_at))
        rss_totals.append(sum(proc.rss_bytes for proc in current.values()))
        pss = [proportional_set_bytes(pid) for pid in current]
        if all(value is not None for value in pss):
            pss_totals.append(sum(pss))
        else:
            missing_pss_samples += 1
        process_counts.append(len(current))
        if sampled_at >= finish:
            break
        last, previous_sample_at = current, sampled_at
        last_cgroup = final_cgroup
        time.sleep(max(0, min(interval, finish - time.monotonic())))

    def summary(values, units=1):
        if not values:
            return None
        return {"median": round(statistics.median(values) / units, 2), "peak": round(max(values) / units, 2)}

    return {
        "phase": phase, "kernel": platform.release(), "architecture": platform.machine(),
        "visible_cpus": len(os.sched_getaffinity(0)), "elapsed_seconds": round(sampled_at - start, 2),
        "samples": len(rss_totals), "processes": summary(process_counts),
        "rss_mib": summary(rss_totals, 1024 ** 2), "pss_mib": summary(pss_totals, 1024 ** 2),
        "pss_incomplete_samples": missing_pss_samples, "cpu_cores": summary(core_usage),
        "scope_marker_available": marker is not None,
        "cpu_accounting": "cgroup" if scope else "surviving_process_deltas",
        "cgroup": str(scope) if scope else None,
        "limits": execution_limits(scope or cgroup_path(sway) or CGROUP),
        "cgroup_memory_mib": summary(memory_totals, 1024 ** 2),
        "cgroup_lifetime_peak_mib": (final_cgroup["memory_peak_bytes"] / 1024 ** 2
                                     if final_cgroup and final_cgroup["memory_peak_bytes"] is not None else None),
        "processes_and_threads": summary(task_counts),
        "cpu_throttled_seconds": ((final_cgroup["throttled_usec"] - first_cgroup["throttled_usec"]) / 1_000_000
                                  if final_cgroup else None),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sway-pid", type=int, required=True)
    parser.add_argument("--engine-pid", type=int, action="append", required=True)
    parser.add_argument("--browser-pid", type=int, action="append", default=[])
    parser.add_argument("--phase", choices=["idle", "active", "streaming", "suspended", "wake"], required=True)
    parser.add_argument("--cgroup", type=Path, help="Dedicated desktop scope (normally detected automatically)")
    parser.add_argument("--seconds", type=float, default=30)
    parser.add_argument("--interval", type=float, default=1)
    args = parser.parse_args()
    if not (0.1 <= args.interval <= args.seconds <= 600):
        parser.error("require 0.1 <= interval <= seconds <= 600")
    if min(args.sway_pid, *args.engine_pid, *args.browser_pid) <= 1:
        parser.error("supply the actual compositor and engine PIDs")
    try:
        print(json.dumps(collect(args.sway_pid, args.engine_pid, args.browser_pid, args.phase,
                                 args.seconds, args.interval, args.cgroup), indent=2))
    except (OSError, ValueError) as error:
        parser.exit(1, f"Cannot sample the desktop: {error}\n")


if __name__ == "__main__":
    main()
