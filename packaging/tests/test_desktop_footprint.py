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
