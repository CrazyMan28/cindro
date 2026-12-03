# Security overhaul: release and upgrade verification

The approval engine, migrations and configuration RPCs are compiled into `jarvisd`.
There is no separate security daemon to install or activate. Desktop QML is compiled
into the Linux and Windows applications. Android and iOS use the same authenticated
Core configuration methods; an older client cannot enable a newer mode it does not
understand.

## Repairing incomplete Core updates

The previous AppImage contained `jarvisd` and the sandbox helper, but omitted the
Core installer support bundle. Updating its extracted binaries could leave the
Claude guard, headless desktop helper and service units from another checkout.
Furthermore, `--update` forced its own post-install check to fail, and an already
running Core service was never restarted after the symlink changed.

Each AppImage now includes `usr/share/cindro/runtime/`, with a versioned SHA-256
inventory of all 22 Core support files. The inventory includes the installer,
Claude guard, desktop and sandbox helpers, pairing/migration tools, watchdog,
backup helpers, system units and polkit rule. `core-runtime.py` validates the
complete inventory and rejects missing/modified files and symlink escapes. This
is an integrity/completeness check, not a replacement for authenticating the release
distribution channel.

The Core installer validates the extracted support bundle before switching to
an immutable application tree. Reinstalling a version creates a fresh tree, so
removed files cannot survive from an earlier extraction and a running executable
is never overwritten. The installer updates helpers and units from that exact
release, records a pending restart, and restarts only `cindro-jarvisd.service` and
`cindro-outpost.service` after their support checks pass. A failed restart remains
pending and is retried on the next installer run. An interrupted partial run must
be resumed without `--only` or `--skip` to finish the update.

Releases predating this inventory, including v0.12.168, retain compatibility with
the source installer bundle. Updating to the overhaul release should use the new
installer and its matching AppImage together. For example, on the **disposable or
explicitly authorized Core host**:

```sh
sudo bash packaging/cindro-core-install.sh --role vm --update \
  --appimage /path/to/Cindro-<version>-x86_64.AppImage
```

The existing state under `/srv/cindro/state` is retained. The installer does not
reset security rules, reviewer credentials, device identities, conversations or
resource permissions. Retain the previous application tree until acceptance is
complete; database migrations may require restoring a compatible backup before
downgrading the daemon. No production Core or personal device is used by these
automated tests.

Local source installations also stage executables and rename them into
`~/.local/bin`, including the personal-desktop sandbox helper. Updating a running
binary no longer hits `ETXTBSY`. The source updater reports build, engine refresh
and installation failures instead of swallowing them and claiming success. If the
runtime installed successfully but its user service could not restart, the result
explicitly reports `restart_required`.
Failed source upgrades retain a private pending-installation marker so advancing
the Git checkout cannot make the next retry falsely report an up-to-date runtime.

## Verification commands and evidence

The disposable installer tests exercise full install, no-op rerun, upgrade from an
older extraction, replacement of stale release helpers/units, preservation of
private configuration and conversation fixtures, rejection of incomplete releases,
and restart failure/resume. They use the actual installer and support files with
fake operating-system package/service commands; they do not prove boot-time systemd
or physical device behavior.

```sh
env -u PYTHONPATH python3 -m pytest \
  packaging/tests/test_cindro_core.py packaging/tests/test_core_runtime.py -q
shellcheck -x packaging/cindro-core-install.sh packaging/build-appimage.sh \
  packaging/tests/fakes.sh
```

`packaging/security-upgrade-smoke.py` starts the actual published v0.12.168 daemon
in a disposable HOME, writes supported configuration through its authenticated
RPCs, then starts the new daemon over that state. It checks global preference,
legacy bot restrictions, deterministic rules, reviewer profile and authorization
identities, then adopts inheritance and checks the migrated deny using the
authenticated policy diagnostic and another Core restart. It also verifies that
raw ENGINE callers cannot impersonate a session through `policy.decide`. Model-facing
execution enforcement is a separate signed-gateway acceptance check. The old AppImage is pinned to SHA-256
`7bd9ca7489f5415cce2051f9ef862524568ce4513790c47cd92353ee566ed7e5`.

```sh
env -u PYTHONPATH python3 packaging/security-upgrade-smoke.py \
  --previous-image /path/to/Cindro-0.12.168-x86_64.AppImage \
  --app /path/to/new/squashfs-root
```

Linux release CI builds on Fedora 42 and enforces the existing glibc 2.41 baseline.
`appimage-server-smoke.py` now verifies the bundled support inventory before testing
the frozen browser engine and real packaged Core. The engine freeze is required;
its failure no longer produces an apparently successful but incomplete release.
The Outpost freeze is required too because the installed Core service starts it.
The release must contain all six Outpost peer binaries (Linux and macOS on amd64
and arm64, Windows on amd64 and 386). Linux release CI installs Go and enables
the toolchain version required by `outpost-agent/go.mod`; Windows cross-compile
and hub-freeze failures are fatal. Package checks verify every peer binary and
start the frozen hub with a private configuration to check health and the
operator/model-token authorization boundary.
The frozen engine entry point also dispatches its two supported re-exec workers,
background jobs and the widget supervisor. Previously Linux's entry ignored the
workers' `-m` arguments and started another HTTP engine instead. The actual frozen
package check now runs background-job help, rejects arbitrary module dispatch,
starts a private widget supervisor, and verifies its graceful shutdown and pidfile
cleanup. Private engine health checks suppress the unrelated host supervisor.
`CINDRO_PACKAGE_BUILD_DIR` permits a separate build tree for baseline packaging
without sharing another toolchain's CMake cache.

Windows CI installs the actual Inno Setup package and compares **every staged
release file's bytes** with the installed payload using
`windows/scripts/verify-dist-install.ps1`. Its paired upgrade regression starts
the published v0.12.168 application, upgrades it with the current installer while
preserving its identity/server pin, then compares the upgraded files too. The
previous Windows installer is pinned to SHA-256
`d5c102f83108572cd2e915adf6d1af53a7f1adde4ac025304b8c273c4df619e8`.
The installer refreshes the release-managed engine, isolation and paired-browser
directories completely; the upgrade regression plants retired helper fixtures and
checks that they disappear while AppData pairing identities remain unchanged.

The implementation tracker and PR record the runs actually completed. Configuring
CI is not evidence that its Windows, Android or iOS job has passed. Native Windows
installation requires a Windows runner; iOS compilation and simulator installation
require Xcode on macOS. Physical consent, hardware takeover, DPI behavior on a
personal laptop, and production upgrade acceptance remain distinct from protocol
fixtures and disposable package checks.

## Completed local package verification

The development AppImage built from final production source milestone `8160f1d3` is
`Cindro-0.12.169-dev-x86_64.AppImage`, SHA-256
`5a9adcdf5f3a68378dc651cf0fece1fa605027e45cde6636423ec948555f9124`.
This is a disposable verification artifact, not a published release.

| Check | Observed result |
| --- | --- |
| Fedora 44 complete packaging suite | 164 passed; four real-desktop opt-in cases skipped in this run. Includes actual Core watchdog restart and the real PowerShell payload verifier. |
| Fedora 42 release build | Both shipped C++ targets, both frozen Python services, all six cross-compiled Outpost peers, Qt deployment and AppImage creation passed. |
| Actual AppImage glibc gate | 688 ELF files checked; highest requirement 2.39, below the 2.41 baseline. |
| Actual AppImage on Debian trixie | Qt self-test, support manifest, authenticated private engine, frozen worker dispatch/lifecycle, browser assets, Outpost authority separation, Core version and exact `8160f1d3` source identity, SQLite/schedules, real npm Codex app-server startup and remote event/fixture turn passed. The model response is explicitly a fixture. |
| Actual packaged native desktop | One fresh run as UID 1000 in the disposable isolation container, using bundled Qt and real npm Codex against a deterministic local Responses endpoint, passed discovery, signed native cards, executive restart/pixel/attachment continuity, signed specialist operations and specialist identity/catalog/desktop checks. Host-native and foreign MCP tools were absent. |
| Actual published v0.12.168 to new packaged Core | Global mode, legacy bot restrictions, hard rule, reviewer profile, all four identity/credential files and standing conversation preserved; adopted inheritance and migrated deny survived restart; raw ENGINE session impersonation refused. |
| Actual frozen background runner | A disposable `printf` job completed and persisted exit code zero. This verifies frozen dispatch and execution; it does not claim namespace confinement. |

Small sanitized evidence is committed alongside this document:
[artifact identity and scope](security-overhaul/evidence/packaging/final8160-artifact.json),
[164-test result](security-overhaul/evidence/packaging/packaging-tests.txt),
[Debian runtime](security-overhaul/evidence/packaging/final8160-debian-server.txt),
[published-version upgrade](security-overhaul/evidence/packaging/final8160-upgrade.txt),
[glibc baseline](security-overhaul/evidence/packaging/final8160-glibc.txt),
[native desktop](security-overhaul/evidence/packaging/final8160-native.txt), and
[frozen background execution](security-overhaul/evidence/packaging/final8160-background-runner.txt).

The full package suite used a coherent immutable Fedora 44 Core checkpoint;
the installation helpers are unchanged between `245f15cc` and `8160f1d3`.
The AppImage and published-version migration checks used the final `8160f1d3`
packaged binaries. Native desktop isolation, Windows installation and mobile
platform evidence are recorded separately in the overhaul verification report.
