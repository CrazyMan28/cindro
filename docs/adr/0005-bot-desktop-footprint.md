# ADR 0005: Size bot desktops from measured CPU and memory

**Status:** provisional, pending R710 measurements ([#566](https://github.com/CrazyMan28/cindro/issues/566))

[ADR 0001](0001-cindro-core-bot-desktops.md) defines the nested Sway desktop.
The VM budget is 4 vCPU, with 6 as the authorized maximum. CPU limits, the
awake desktop cap, and the memory budget need measurements from the R710
running its ordinary CI workload.

## Local baseline

A disposable Linux lab ran one Sway desktop, the bundled PyInstaller engine,
and Chrome for Testing 158 with an isolated profile. The processes had three
visible execution CPUs under the lab's affinity mask. Each phase sampled 16
times over 15 seconds. The active phase performed three local navigations and
24 real Chromium screenshots. The lab browser used a sandbox-disabled fixture.

| Phase | Peak processes | RSS median / peak | CPU cores median / peak |
| --- | ---: | ---: | ---: |
| Idle, browser open | 17 | 1555.44 / 1556.60 MiB | 0.01 / 0.05 |
| Active | 17 | 1570.26 / 1580.64 MiB | 0.09 / 0.19 |

RSS sums the resident pages reported for all sampled processes. Shared pages
can count more than once. The lab could not read every process's PSS, so it
reported no combined PSS. CPU samples include deltas for processes present at
both sample boundaries. Short-lived child work may be undercounted. If the
desktop scope marker is unavailable, the fallback finds descendants of the
supplied PIDs and can miss processes that have detached from them.

## R710 acceptance

1. On the installed Fedora VM, open an ordinary bot desktop and exercise its
   isolated Chromium. Obtain its dedicated `desktop-*` cgroup and supervisor
   PIDs from the service user's process tree and `desktop.list` resource
   identity. Public desktop metadata deliberately omits engine addresses,
   credentials and PIDs. Find the Chromium main PID from the process list for
   that exact persistent profile; do not publish its command line or cookies.
2. Stage the sampler from this checkout in a temporary path readable by the
   Cindro service user. Substitute the three observed PIDs and include another
   `--engine-pid` for every engine sharing that desk. Use 60-second runs.

   ```sh
   sampler_dir=$(sudo mktemp -d /var/tmp/cindro-footprint.XXXXXX)
   sudo chgrp cindro "$sampler_dir"
   sudo chmod 0750 "$sampler_dir"
   sudo install -o root -g cindro -m 0640 scripts/desktop_footprint.py "$sampler_dir/sample.py"
   sudo -u cindro env -u PYTHONPATH python3 "$sampler_dir/sample.py" \
     --sway-pid SWAY_PID --engine-pid ENGINE_PID --browser-pid CHROMIUM_PID \
     --phase idle --seconds 60
   ```

3. Repeat with `--phase active` while the bot navigates Chromium and the native
   app displays its desk. Record the workload and actual viewport/stream rate.
   Repeat with two awake desktops and sample both concurrently during the same
   workload. Run an optional three-desk trial after the installed runtime supports
   an authorized cap of three and the two-desk run shows chat and CI have headroom.
   Collect host CPU pressure, VM available RAM, and a normal chat-turn latency during each run. Leave the production runner
   allocations and guest power states alone.
4. Record the measured CPU, peak RSS, and PSS when available in this ADR. Use
   the results to validate the provisional two-desktop cap and select quotas
   before increasing the permitted number of awake desktops.

The local baseline does not set R710 resource defaults.

## Enforced limits and measurement method

Core places the compositor, engine, browser and launched applications in one
desktop cgroup before execution. Descendants inherit that scope. The initial
budget remains one CPU and 2048 MiB per desktop; the active-pool default remains
two. These are provisional controls, not new R710 measurements. Increasing the
active cap to three requires sufficient headroom during a two-desktop trial.

Each scope has `cpu.weight=50`, compared with the daemon subgroup's default
100, and `pids.max=512` (including threads). Memory reclaim starts at seven
eighths of the configured hard limit, swap is disabled for the scope, and
`memory.oom.group=1` makes an exhausted workload fail as a group rather than
leaving an engine serving a half-dead desktop. The installed service must
delegate the CPU, memory and process controllers. Core confirms the kernel's
`cgroup.events` freeze state before releasing the active slot; a transition
that misses its bounded deadline fails and restores the preceding request.
Suspension releases CPU capacity but retains memory and browser state. Seven
suspended identities must therefore be included in the VM memory trial.

Every desktop scope is below a shared `desktops` cgroup, separate from Core's
`daemon` subgroup. Its default combined budget is two CPU cores, 1024 tasks,
and at most 6 GiB of RAM. The memory cap is reduced to 60% of the smallest
physical/ancestor cgroup allowance, or half that allowance on systems below
8 GiB. Aggregate reclaim starts at five sixths of the cap; Core's own subgroup
receives up to 512 MiB of `memory.low` protection. An operator can set
`CINDRO_DESKTOP_TOTAL_CPU_PERCENT` to 100–300 to tune combined desktop CPU
capacity; per-desktop limits and the active cap still apply.

The aggregate limit includes frozen desktops, so seven identities cannot each
retain their full per-desktop allowance and exhaust Core's memory. When RAM
cannot retain all applications, a selected desktop can be killed as a group
and must cold-start from persistent state. This preserves profiles/files but
cannot promise retention of unsaved application state after an OOM. Core
reports per-desktop and aggregate memory events, pressure and peak usage so
the cause is observable. Aggregate OOM grouping is disabled; individual
desktop grouping is enabled, keeping the selected workload boundary intact.

The sampler now detects dedicated `desktop-*` cgroups and reads `cpu.stat`
instead of inferring their CPU usage only from surviving process IDs. This
includes work by children that exit between samples. It reports sampled
`memory.current`, lifetime `memory.peak`, task counts, CPU throttling and the
minimum available CPU/memory quota across the cgroup's ancestors. Lifetime
peak can predate the selected phase; RSS still counts shared pages more than
once. An environment without a dedicated scope is explicitly labeled
`surviving_process_deltas`; its CPU result can omit short-lived children.

Run separate `idle`, `active`, `streaming`, `suspended` and `wake` phases.
Record actual workload, viewport, stream rate and whether the Chromium sandbox
is enabled. Compare one and two simultaneous desktops, then seven identities
with only two active; include a normal chat turn and scheduling/notification
latency under load. Do not equate a container test or sandbox-disabled browser
fixture with the installed Fedora VM or physical client acceptance.

`desktop_resources_test --delegated` exercises real kernel limits, read-only
quota protection, confirmed freeze/thaw and a group OOM in a disposable
delegated `cindro-jarvisd.service/daemon` hierarchy. Its ordinary ctest invocation
checks budget parsing only. Real kernel execution remains owed when systemd
delegation is unavailable; the flag must not be reported as a passing kernel
test unless it actually ran.

## Cloud source-engine acceptance sample (2026-12-01)

The complete isolated Sway/Chromium/extension/MCP fixture sampled each phase
for 10 seconds (11 samples). The cloud host exposed five CPUs with an ancestor
quota of four CPU cores and a 16 GiB memory allowance; kernel 6.18.64, x86_64.
These are source-engine cloud measurements, separate from the older packaged
engine baseline above and from the required Fedora R710 trial. Chromium's
sandbox remained enabled. A lab-only public CA import enabled ordinary TLS
verification through the environment's trusted upstream proxy.

| Phase | Median PSS MiB | Median RSS MiB | Median CPU cores | Peak CPU cores |
| --- | ---: | ---: | ---: | ---: |
| Sway + engine, before Chromium | 144.35 | 176.30 | 0.00 | 0.04 |
| One desktop + idle Chromium | 493.23 | 850.30 | 0.01 | 0.32 |
| One desktop + active Chromium fixture | 531.82 | 909.28 | 0.09 | 0.16 |
| Two desktops + Chromium | 870.11 | 1805.41 | 0.11 | 0.15 |
| Two thumbnail streams | 855.58 | 1791.78 | 0.09 | 0.15 |
| Two desktops, one live stream at 960 px / 4 fps | 847.85 | 1787.12 | 0.24 | 0.36 |
| Two active desktops + one suspended | 964.86 | 1964.94 | 0.09 | 0.14 |

Both desktop supervisor trees and all observed descendants are included.
PSS was readable for every sample. RSS counts shared pages repeatedly; CPU
uses surviving-process deltas and can miss children that finish between samples.
Provider CLI/model processes are excluded. Core was measured separately:
its RSS remained about 40–42 MiB and each 10-second phase used 0–300 ms of
Core CPU. This does not measure model latency or total simultaneous-agent cost.

The two cold wakes took 1.842 and 1.614 seconds. First authenticated stream
frames arrived in 163 and 116 ms. Seven standing identities discovered their
computer catalogs while the active cap remained two; this does not claim seven
concurrently active graphical desktops. The default cap remains two, with
three available only after the installed workload shows sufficient headroom.

The lab explicitly used `CINDRO_DESKTOP_ALLOW_UNMANAGED_LAB=1`: namespace
isolation was active, but per-desktop kernel quota, OOM and freezer enforcement
were not available. Their real service test and R710 measurements remain owed.

A separate three-identity pool run resumed a suspended browser in 491 ms and
verified its DOM state remained intact. The suspended row above includes its
retained memory; the lab used signal suspension, not a delegated cgroup freezer.

### Component sample and coverage check

A separate 10.034-second idle example.com run took 11 samples of disjoint
process groups. Chromium's root was identified through its private profile lock
and namespace PID/ancestry, since the lab hid its argv. The original combined
sampler was independently compared with the complete supervisor descendant
tree: all 28 processes, including all 13 Chromium processes, were included;
none were missing or duplicated. All host UIDs matched the supervisor owner,
and PSS was readable for every included process.

| Component | Median RSS MiB | Median PSS MiB | Median CPU cores |
| --- | ---: | ---: | ---: |
| Sway and its supervisor | 74.398 | 48.520 | 0.005 |
| Engine and its supervisor | 121.535 | 104.947 | 0.000 |
| Chromium process tree | 685.164 | 356.768 | 0.005 |
| Complete desktop | 881.098 | 510.234 | 0.010 |
| Core, measured separately | 39.363 | 33.966 | 0.000 |

This sample had no stream or active model workload. CPU uses surviving-process
deltas; RSS duplicates shared pages across processes. The provider used for
setup was a Python protocol fixture, so its overhead is deliberately excluded
from production-provider claims. All disposable processes stopped and their
private lab directories were removed after measurement.
