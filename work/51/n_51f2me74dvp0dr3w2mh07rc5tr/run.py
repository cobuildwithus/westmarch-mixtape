"""Rebuild one published score from the compact record in a Westmarch sandbox."""
import hashlib
import json
from pathlib import Path


def replay(work: Path, inputs: Path, out: Path) -> None:
    entry = json.loads((work / "entry.yaml").read_bytes())
    pin, = json.loads((work / "inputs.lock").read_bytes())
    raw = (inputs / pin["sha256"]).read_bytes()
    if hashlib.sha256(raw).hexdigest() != pin["sha256"]:
        raise ValueError("Record does not match its digest")
    row = json.loads(raw)
    score = row["score"]
    if (entry["targets"] != ["uri:mixtape:" + row["song"]]
            or type(score) not in (int, float) or not 0 <= score <= 10
            or int(score * 10) != score * 10
            or entry["meta"] != row):
        raise ValueError("Inconsistent score record")
    result = dict(song=row["song"], review=row["review"], tenths=int(score * 10),
                  prompt=row["prompt"], receiptId=row["receiptId"])
    (out / "result.json").write_text(json.dumps(result, sort_keys=True) + "\n", encoding="utf8")


if __name__ == "__main__":
    replay(Path("/work"), Path("/inputs"), Path("/out"))
