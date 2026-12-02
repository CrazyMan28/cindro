from scripts import desktop_footprint as sampler


def test_process_stat_handles_parens_and_reads_linux_ticks(tmp_path, monkeypatch):
    monkeypatch.setattr(sampler, "PROC", tmp_path)
    entry = tmp_path / "123"
    entry.mkdir()
    fields = ["0"] * 22
    fields[0] = "S"
    fields[1] = "12"
    fields[11:13] = ["30", "7"]
    fields[19] = "1001"
    fields[21] = "20"
    (entry / "stat").write_text("123 (chromium (fixture)) " + " ".join(fields))
    stat = sampler.process_stat(123)
    assert stat.parent == 12
    assert stat.start_ticks == 1001
    assert stat.cpu_ticks == 37
    assert stat.rss_bytes == 20 * sampler.os.sysconf("SC_PAGE_SIZE")


def test_kernel_scope_and_explicit_pids_select_only_the_desktop():
    import os

    marker = sampler.scope_marker(os.getpid())
    desktop = sampler.desktop_processes({os.getpid()}, marker, os.getuid())
    assert os.getpid() in desktop
    assert sampler.process_stat(os.getpid()).start_ticks == desktop[os.getpid()].start_ticks


def test_scope_accounting_keeps_exited_child_cpu_and_reads_ancestor_limits(tmp_path, monkeypatch):
    hierarchy = tmp_path / "cgroup"
    scope = hierarchy / "desktop-fixture"
    scope.mkdir(parents=True)
    monkeypatch.setattr(sampler, "CGROUP", hierarchy)
    (hierarchy / "cpu.max").write_text("200000 100000")
    (hierarchy / "memory.max").write_text(str(4 << 30))
    (scope / "cpu.max").write_text("75000 100000")
    (scope / "memory.max").write_text(str(2 << 30))
    (scope / "memory.current").write_text(str(128 << 20))
    (scope / "memory.peak").write_text(str(192 << 20))
    (scope / "pids.current").write_text("17")
    (scope / "cpu.stat").write_text("usage_usec 1234567\nthrottled_usec 4567\n")
    sample = sampler.cgroup_sample(scope)
    assert sample == {"cpu_usec": 1234567, "memory_bytes": 128 << 20,
                      "memory_peak_bytes": 192 << 20, "processes_and_threads": 17,
                      "throttled_usec": 4567}
    # No live child PID is needed to preserve CPU already accounted by Linux.
    (scope / "cpu.stat").write_text("usage_usec 2234567\nthrottled_usec 5567\n")
    assert sampler.cgroup_sample(scope)["cpu_usec"] - sample["cpu_usec"] == 1_000_000
    assert sampler.execution_limits(scope) == {"cpu_quota_cores": 0.75, "memory_limit_mib": 2048}
    (scope / "cpu.max").write_text("max 100000")
    assert sampler.execution_limits(scope)["cpu_quota_cores"] == 2


def test_scope_detection_rejects_container_and_unrelated_desktop(tmp_path, monkeypatch):
    import pytest

    proc = tmp_path / "proc"
    hierarchy = tmp_path / "cgroup"
    (hierarchy / "desktop-a").mkdir(parents=True)
    (hierarchy / "desktop-b").mkdir()
    (proc / "123").mkdir(parents=True)
    (proc / "123" / "cgroup").write_text("0::/\n")
    monkeypatch.setattr(sampler, "PROC", proc)
    monkeypatch.setattr(sampler, "CGROUP", hierarchy)
    assert sampler.scope_for({123}) is None
    with pytest.raises(ValueError, match="Every desktop"):
        sampler.scope_for({123}, hierarchy / "desktop-a")
    (proc / "123" / "cgroup").write_text("0::/desktop-a\n")
    assert sampler.scope_for({123}) == hierarchy / "desktop-a"
    with pytest.raises(ValueError, match="Every desktop"):
        sampler.scope_for({123}, hierarchy / "desktop-b")
    with pytest.raises(ValueError, match="below /sys/fs/cgroup"):
        sampler.scope_for({123}, hierarchy)
