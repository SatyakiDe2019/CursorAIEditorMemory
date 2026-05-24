"""Tests for script versioning."""

from pathlib import Path

from inbuilt_memory.versioning import (
    VersionStore,
    _versioned_filename,
    format_version_display_label,
    parse_libraries_from_manifest,
)


def test_format_version_display_label():
    assert format_version_display_label("a.py", is_base=True) == "a.py (base version)"
    label = format_version_display_label(
        "a.py", "2026-03-17T16-14-45_v3"
    )
    assert label == "a.py (a_17.Mar.2026.16.14)"


def test_parse_package_json_libraries():
    content = '{"dependencies":{"react":"^18.2.0","lodash":"4.17.21"}}'
    libs = parse_libraries_from_manifest("package.json", content)
    names = {x["library_name"] for x in libs}
    assert "react" in names
    assert "lodash" in names


def test_versioned_filename():
    name = _versioned_filename("capture.sh", "2026-05-17T14-30-45_v1")
    assert name == "capture_2026-05-17T14-30-45_v1.sh"


def test_snapshot_and_restore(tmp_path: Path):
    src = tmp_path / "src"
    src.mkdir()
    script = src / "app.py"
    script.write_text("v1\n", encoding="utf-8")

    store = VersionStore(tmp_path)
    vid = store.snapshot_file("t1", str(script), generation_id="gen-1")
    assert vid is not None
    assert "v1" in vid

    script.write_text("v2\n", encoding="utf-8")
    store.snapshot_file("t1", str(script), generation_id="gen-2")
    versions = store.list_versions("t1")
    assert len(versions) == 2

    bundle = tmp_path / ".inbuilt-memory" / "versions" / "t1" / vid
    assert (bundle / "scripts" / f"app_{vid}.py").exists()

    script.write_text("v2-current\n", encoding="utf-8")
    restored = store.restore_version("t1", vid)
    assert restored == ["src/app.py"]
    assert script.read_text(encoding="utf-8") == "v1\n"


def test_list_versions_recovers_from_disk_when_index_truncated(tmp_path: Path):
    script = tmp_path / "app.py"
    script.write_text("v1\n", encoding="utf-8")
    store = VersionStore(tmp_path)
    v1 = store.snapshot_file("t3", str(script), generation_id="g1")
    script.write_text("v2\n", encoding="utf-8")
    store.snapshot_file("t3", str(script), generation_id="g2")

    index_path = tmp_path / ".inbuilt-memory" / "versions" / "t3" / "index.json"
    index_path.write_text(
        '{"thread_id":"t3","next_version":99,"versions":[]}', encoding="utf-8"
    )

    recovered = store.list_versions("t3")
    assert len(recovered) == 2
    assert v1 in {v["id"] for v in recovered}


def test_restore_single_file(tmp_path: Path):
    a = tmp_path / "a.py"
    b = tmp_path / "b.py"
    a.write_text("a1", encoding="utf-8")
    b.write_text("b1", encoding="utf-8")

    store = VersionStore(tmp_path)
    vid = store.snapshot_file("t2", str(a), generation_id="g1")
    store.snapshot_file("t2", str(b), generation_id="g1")

    a.write_text("a2", encoding="utf-8")
    b.write_text("b2", encoding="utf-8")
    store.restore_version("t2", vid, "a.py")
    assert a.read_text(encoding="utf-8") == "a1"
    assert b.read_text(encoding="utf-8") == "b2"
