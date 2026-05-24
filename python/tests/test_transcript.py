from pathlib import Path

from inbuilt_memory.transcript import extract_user_prompts, find_transcript_path


def test_extract_user_prompts_from_fixture(tmp_path: Path):
    transcript = tmp_path / "t.jsonl"
    transcript.write_text(
        '{"role":"user","message":{"content":[{"type":"text","text":"'
        '<user_query>First question here</user_query>"}]}}\n'
        '{"role":"user","message":{"content":[{"type":"text","text":"'
        '<user_query>Second question here</user_query>"}]}}\n',
        encoding="utf-8",
    )
    prompts = extract_user_prompts(transcript)
    assert prompts == ["First question here", "Second question here"]


def test_find_transcript_path_missing():
    assert find_transcript_path("nonexistent-thread-id-xyz") is None
