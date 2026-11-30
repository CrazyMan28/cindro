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
   isolated Chromium. From the control response for `agent_desktop.info`, read
   `sway_pid` and `engine_pid` for the chosen session. Keep the response private
   because current daemon versions can include an engine bearer. Find the
   Chromium main PID from the bot profile's `SingletonLock` symlink or the
   process list for that exact profile.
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
