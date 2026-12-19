#!/usr/bin/env python3
"""ReceiptRush · ไฟล์หลักฐานของ Vast.ai ใน evidence/live/ (README ขั้นที่ 2 ข้อ 1 · ขั้นที่ 7 ข้อ 1 และ 3)

  strip  : ผลของ `vastai show instance <id> --raw` → vast_instance_start.json / vast_instance_end.json
           ลบค่าของ key ที่เป็นความลับ (ทุกระดับของ JSON): extra_env · jupyter_token · onstart · ssh_key
           และ key ที่ชื่อมี token · secret · password · api_key · authorization · cookie
           (ค่าที่ลบแทนด้วย "[removed]" · key ยังอยู่) · แล้วสแกนซ้ำหาสตริงที่หน้าตาเหมือนความลับ (github_pat_ ·
           ghp_ · hf_ · คีย์ฐาน 16 ยาว ≥ 40 ตัว) ถ้าเจอ → exit 1 และไม่เขียนไฟล์
  empty  : ผลของ `vastai show instances` → instances_empty.txt (บรรทัดแรก = เวลา UTC) · exit 1 ถ้ายังเห็นป้ายเครื่อง

  vastai show instance $ID --raw | python3 hw/app/tools/vast_evidence.py strip - ~/evidence/evidence/live/vast_instance_start.json
  vastai show instances          | python3 hw/app/tools/vast_evidence.py empty - <evidence clone>/evidence/live/instances_empty.txt
  python3 hw/app/tools/vast_evidence.py --self-test
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

TAG = "hw-56b-y7d6wx"
SECRET_KEYS = {"extra_env", "jupyter_token", "onstart", "ssh_key", "ssh_keys", "env", "onstart_cmd", "args_str"}
SECRET_KEY_RE = re.compile(r"token|secret|passw|api_?key|authorization|cookie|private_key", re.I)
SECRET_VAL_RE = re.compile(r"github_pat_[A-Za-z0-9_]{20,}|ghp_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}"
                           r"|\b[0-9a-f]{40,}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----")
REMOVED = "[removed]"


def strip(obj, path="", removed=None):
    removed = [] if removed is None else removed
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            p = f"{path}.{k}" if path else k
            if (k in SECRET_KEYS or SECRET_KEY_RE.search(k)) and v not in (None, "", [], {}):
                out[k] = REMOVED
                removed.append(p)
            else:
                out[k] = strip(v, p, removed)
        return out
    if isinstance(obj, list):
        return [strip(v, f"{path}[{i}]", removed) for i, v in enumerate(obj)]
    return obj


def leftover(obj) -> list[str]:
    hits = []
    for m in SECRET_VAL_RE.finditer(json.dumps(obj, ensure_ascii=False)):
        hits.append(m.group(0)[:12] + "…")
    return hits


def read_in(src: str) -> str:
    return sys.stdin.read() if src == "-" else Path(src).read_text(encoding="utf-8")


def cmd_strip(src: str, dst: str) -> int:
    data = json.loads(read_in(src))
    removed: list[str] = []
    clean = strip(data, removed=removed)
    hits = leftover(clean)
    if hits:
        print(f"ยังพบค่าที่หน้าตาเหมือนความลับ {len(hits)} จุด: {hits[:5]} · ไม่เขียนไฟล์ ตรวจด้วยตาแล้วเพิ่ม key ใน SECRET_KEYS",
              file=sys.stderr)
        return 1
    label = clean.get("label") if isinstance(clean, dict) else None
    Path(dst).parent.mkdir(parents=True, exist_ok=True)
    Path(dst).write_text(json.dumps(clean, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {dst} · ลบค่า {len(removed)} key: {', '.join(removed) or '-'} · label = {label!r}")
    if label != TAG:
        print(f"WARNING: label ของเครื่องไม่ใช่ {TAG} (K2)", file=sys.stderr)
    return 0


def cmd_empty(src: str, dst: str) -> int:
    text = read_in(src)
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    Path(dst).parent.mkdir(parents=True, exist_ok=True)
    Path(dst).write_text(f"{now}\n{text.rstrip()}\n", encoding="utf-8")
    still = TAG in text
    print(f"wrote {dst} · บรรทัดแรก {now} · " + ("ยังเห็นเครื่องป้ายนี้! (ลบไม่สำเร็จ)" if still else f"ไม่มี {TAG}"))
    return 1 if still else 0


def self_test() -> int:
    sample = {"id": 1234567, "label": TAG, "gpu_name": "RTX 4090", "num_gpus": 2, "dph_total": 0.71,
              "ssh_host": "ssh5.vast.ai", "ssh_port": 12345, "jupyter_token": "abc" * 20,
              "extra_env": [["GH_EVIDENCE_TOKEN", "github_pat_" + "A" * 40]], "onstart": "echo hi",
              "ssh_key": "ssh-ed25519 AAAA", "instance_api_key": "k" * 30, "nested": {"api_key": "x" * 50},
              "image_uuid": "pytorch/pytorch:2.5.1-cuda12.4-cudnn9-runtime"}
    removed: list[str] = []
    clean = strip(sample, removed=removed)
    assert clean["jupyter_token"] == REMOVED and clean["extra_env"] == REMOVED and clean["onstart"] == REMOVED
    assert clean["ssh_key"] == REMOVED and clean["instance_api_key"] == REMOVED and clean["nested"]["api_key"] == REMOVED
    assert clean["ssh_port"] == 12345 and clean["label"] == TAG and clean["dph_total"] == 0.71
    assert not leftover(clean), leftover(clean)
    assert leftover({"note": "github_pat_" + "B" * 30})
    with tempfile.TemporaryDirectory() as td:
        src, dst = Path(td) / "in.json", Path(td) / "out" / "vast_instance_start.json"
        src.write_text(json.dumps(sample))
        assert cmd_strip(str(src), str(dst)) == 0
        assert "github_pat_" not in dst.read_text()
        (Path(td) / "ls.txt").write_text("ID  Machine  Status  Label\n")
        assert cmd_empty(str(Path(td) / "ls.txt"), str(Path(td) / "instances_empty.txt")) == 0
        assert re.match(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\n", (Path(td) / "instances_empty.txt").read_text())
        (Path(td) / "ls2.txt").write_text(f"1234567  m  running  {TAG}\n")
        assert cmd_empty(str(Path(td) / "ls2.txt"), str(Path(td) / "e2.txt")) == 1
    print(f"[self-test] ลบค่า {len(removed)} key ({', '.join(removed)}) · instances_empty ถูกทั้ง 2 แบบ · OK")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", nargs="?", choices=["strip", "empty"])
    ap.add_argument("src", nargs="?", help="ไฟล์ input หรือ - (stdin)")
    ap.add_argument("dst", nargs="?")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args(argv)
    if a.self_test:
        return self_test()
    if not (a.cmd and a.src and a.dst):
        ap.error("ต้องใส่ cmd src dst")
    return cmd_strip(a.src, a.dst) if a.cmd == "strip" else cmd_empty(a.src, a.dst)


if __name__ == "__main__":
    sys.exit(main())
