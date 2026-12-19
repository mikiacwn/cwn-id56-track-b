#!/usr/bin/env python3
"""ReceiptRush · ขั้น C1 → results/deploy/E2E.md (10 รายการแรกของ ORDER ที่ส่งผ่านเว็บ)

  1. (ถ้าใส่ --submit) ล็อกอิน staff1 แล้วส่ง 10 ภาพแรกของ ORDER เป็น 1 ชุดผ่าน POST /api/batches
     (ปกติให้ gpu_scene.py --scene e2e ส่งผ่านหน้า /submit ในฉาก gpu-e2e แทน แล้วรันสคริปต์นี้แบบไม่ใส่ --submit)
  2. ล็อกอิน reviewer1 (เห็นทุกแผนก) อ่าน GET /api/results รอจนทั้ง 10 รายการมีสถานะสุดท้าย (ไม่เกิน --wait วินาที)
  3. เขียนตาราง: ลำดับ ORDER · id · ชื่อไฟล์ · สถานะ · request_id · x_upstream · attempts · total · conf_pct
     ถ้าชื่อไฟล์เดียวกันมีหลายแถว ใช้แถวที่ seq มากที่สุด (ล้างรายการด้วย /api/test/reset ก่อนขั้น C1 จะไม่มีซ้ำ)
  4. --access-log (สำเนา nginx_access.log จากเครื่องที่เช่า หรือ ssh cat มาเก็บไว้นอก repo): ตรวจว่า request_id
     ทุกตัวพบใน log และ upstream ตรง · นับกลุ่ม GPU (C1a: ต้องมีทั้ง 8001 และ 8002) แล้วเขียนผลลงท้ายไฟล์

  NONCE=... python3 hw/app/tools/make_e2e_md.py --hidden <hidden_eval> --out hw/drafts/E2E.md [--access-log nginx_access.log]
  python3 hw/app/tools/make_e2e_md.py --self-test
ไม่เขียนลง results/ โดยตรงถ้าไม่ระบุ --out (ค่าเริ่มต้น hw/drafts/E2E.md) · exit 1 เมื่อไม่ครบ 10 หรือไม่พบใน log
"""
from __future__ import annotations

import argparse
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import webclient as wc  # noqa: E402

FINAL = {"OK", "WARN", "ALERT", "ERROR"}
TAG = "hw-56b-y7d6wx"


def collect(web: wc.Web, files: list[Path], wait: float, poll=1.0) -> list[dict]:
    names = [f.name for f in files]
    deadline = time.time() + wait
    while True:
        best: dict[str, dict] = {}
        for r in web.results():
            n = r.get("filename")
            if n in names and (n not in best or (r.get("seq") or 0) > (best[n].get("seq") or 0)):
                best[n] = r
        done = [n for n in names if best.get(n, {}).get("status") in FINAL]
        if len(done) == len(names) or time.time() > deadline:
            return [best.get(n) for n in names]
        time.sleep(poll)


def read_access(path: Path) -> dict[str, str]:
    out = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        f = line.split("|")
        if len(f) == 9:
            out[f[0]] = f[2]
    return out


def render(files: list[Path], rows: list[dict | None], web_url: str, access: dict | None) -> tuple[str, bool]:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    lines = [f"# E2E · ขั้น C1 · {TAG}", "",
             f"ส่ง 10 รายการแรกของ `ORDER` ผ่านเว็บบนเครื่องเรา ({web_url} · โหมด GPU) → Dispatcher → SSH tunnel → "
             f"NGINX :8080 บนเครื่องที่เช่า (แบบที่ 3: vLLM 8001 = GPU 0 · 8002 = GPU 1) · ดึงผลจาก `GET /api/results` "
             f"เมื่อ {ts}", "",
             "| # | id | ไฟล์ | สถานะ | request_id | x_upstream | attempts | total | conf_pct |",
             "|---|---|---|---|---|---|---|---|---|"]
    ok = True
    groups = set()
    found = 0
    for k, (f, r) in enumerate(zip(files, rows), 1):
        if not r:
            ok = False
            lines.append(f"| {k} | {f.stem} | {f.name} | (ไม่พบ) | | | | | |")
            continue
        rid, up = r.get("request_id") or "", r.get("upstream") or ""
        if r.get("status") not in FINAL or not rid:
            ok = False
        if up:
            groups.add(up.split(",")[-1].strip().rsplit(":", 1)[-1])
        if access is not None and rid:
            if access.get(rid) == up:
                found += 1
            else:
                ok = False
        lines.append(f"| {k} | {f.stem} | {f.name} | {r.get('status')} | `{rid}` | `{up}` | {r.get('attempts')} | "
                     f"{r.get('total') if r.get('total') is not None else 'null'} | {r.get('conf_pct')} |")
    lines += ["", f"- กลุ่ม GPU ที่ตอบ: {', '.join(sorted(groups)) or '-'} "
                  f"({'ครบทั้ง 2 กลุ่ม' if {'8001', '8002'} <= groups else 'ไม่ครบ 2 กลุ่ม'})"]
    if not {"8001", "8002"} <= groups:
        ok = False
    if access is not None:
        lines.append(f"- ตรวจกับ `results/serving/nginx_access.log`: พบ request_id และ upstream ตรง {found}/{len(files)} รายการ")
    else:
        lines.append("- ยังไม่ได้ตรวจกับ `nginx_access.log` (รันซ้ำด้วย `--access-log` หลัง copy ผลกลับ)")
    lines.append("- ฉากเดียวกันอยู่ใน `evidence/gif/gpu-e2e.gif`")
    return "\n".join(lines) + "\n", ok


def self_test() -> int:
    import tempfile
    import fake_web
    with tempfile.TemporaryDirectory() as td:
        files = []
        for i in range(10):
            p = Path(td) / f"id{i:02d}.jpg"
            p.write_bytes(b"\xff\xd8\xff" + bytes([i]) * 50)
            files.append(p)
        srv, base = fake_web.start()
        try:
            st, _, _ = wc.Web(base).login("staff1").submit(files)
            assert st == 201
            rows = collect(wc.Web(base).login("reviewer1"), files, wait=10, poll=0.2)
        finally:
            srv.shutdown()
        access = {r["request_id"]: r["upstream"] for r in rows}
        md, ok = render(files, rows, base, access)
        assert ok, md
        assert md.count("| OK |") == 10 and "ครบทั้ง 2 กลุ่ม" in md and "10/10" in md
        access.pop(rows[0]["request_id"])
        _, ok2 = render(files, rows, base, access)
        assert not ok2
        _, ok3 = render(files, rows[:9] + [None], base, None)
        assert not ok3
    print("[self-test] 10 รายการ OK · ทั้ง 2 กลุ่ม · ตรวจ log ได้ 10/10 · จับกรณีไม่พบใน log และรายการขาด · OK")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--web", default=wc.DEFAULT_WEB)
    ap.add_argument("--hidden", type=Path, default=Path(os.environ.get("HIDDEN_EVAL_DIR", "hidden_eval")))
    ap.add_argument("--nonce", default=os.environ.get("NONCE", ""))
    ap.add_argument("--submit", action="store_true", help="ส่ง 10 ภาพผ่าน API เอง (ถ้าไม่ได้ส่งในฉาก gpu-e2e)")
    ap.add_argument("--wait", type=float, default=180.0)
    ap.add_argument("--access-log", type=Path)
    ap.add_argument("--out", type=Path, default=wc.APP.parent / "drafts" / "E2E.md")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args(argv)
    if a.self_test:
        return self_test()
    files = wc.order_files(a.hidden, a.nonce)[:10]
    if a.dry_run:
        print(f"[dry-run] 10 แรกของ ORDER: {', '.join(f.name for f in files)} · web {a.web} · out {a.out}")
        return 0
    if a.submit:
        st, _, js = wc.Web(a.web).login("staff1").submit(files)
        print(f"submit: HTTP {st} {js}")
        if st != 201:
            return 1
    rows = collect(wc.Web(a.web).login("reviewer1"), files, a.wait)
    access = read_access(a.access_log) if a.access_log else None
    md, ok = render(files, rows, a.web, access)
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(md, encoding="utf-8")
    print(md)
    print(f"wrote {a.out} · {'ครบ' if ok else 'ยังไม่ครบ/ไม่ตรง'}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
