#!/usr/bin/env python3
"""ReceiptRush · ป้อนงานผ่านเว็บ (โหมด GPU) ระหว่างอัดฉาก gpu-load และ gpu-failover

ทำไมต้องมี: หน้า /telemetry นับเฉพาะคำขอที่ Dispatcher ของเว็บส่ง (loadgen ยิง NGINX ตรง ไม่ผ่านเว็บ)
ถ้าไม่ป้อนงานผ่านเว็บ ตัวนับในฉาก gpu-load จะไม่ขยับ และกลุ่ม GPU 1 จะไม่เปลี่ยนเป็น down ในฉาก gpu-failover

วิธีทำงาน: ล็อกอิน staff1 + staff2 (ส่งงาน) และ admin1 (อ่าน /api/telemetry) · ทุก --interval วินาทีดูค่า pending
ถ้าน้อยกว่า --target ส่งชุดใหม่ --batch ใบ (ภาพจากชุดวัดผลลับเรียงตาม ORDER วนไปเรื่อย ๆ · สลับ staff1/staff2)
ได้ 429 (คิวเต็ม) → รอ Retry-After (ไม่เกิน 10 วินาที) · จบเมื่อครบ --duration · พิมพ์สรุปจำนวนที่ส่งและตัวนับ upstream

  python3 hw/app/tools/web_feeder.py --duration 60 --hidden ~/hw-local/hidden_eval      # NONCE จาก env
  python3 hw/app/tools/web_feeder.py --self-test        # เว็บจำลองในตัว (ไม่ต้องเปิด docker)
  python3 hw/app/tools/web_feeder.py --dry-run ...      # แสดงแผน ไม่ส่งจริง
"""
from __future__ import annotations

import argparse
import itertools
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import webclient as wc  # noqa: E402


def feed(base: str, files: list[Path], duration: float, batch: int, target: int, interval: float,
         log=print, clock=time.monotonic, sleep=time.sleep) -> dict:
    staff = [wc.Web(base).login("staff1"), wc.Web(base).login("staff2")]
    admin = wc.Web(base).login("admin1")
    cyc = itertools.cycle(files)
    t0 = clock()
    sent = batches = rejected = 0
    who = 0
    start = {u["upstream"]: u["count"] for u in admin.telemetry()["upstreams"]}
    while clock() - t0 < duration:
        tel = admin.telemetry()
        if tel["pending"] < target:
            chunk = [next(cyc) for _ in range(batch)]
            st, h, js = staff[who % 2].submit(chunk)
            who += 1
            if st == 201:
                sent += len(chunk)
                batches += 1
            elif st == 429:
                rejected += 1
                ra = min(10.0, float(h.get("Retry-After") or 5))
                log(f"[feeder] 429 คิวเต็ม · รอ {ra:.0f} s")
                sleep(ra)
                continue
            else:
                log(f"[feeder] HTTP {st}: {js}")
        ups = " · ".join(f"{u['upstream']} {u['state']} {u['count']}" for u in tel["upstreams"])
        log(f"[feeder] +{clock() - t0:5.1f}s pending {tel['pending']:3d} · ส่งแล้ว {sent} · {ups}")
        sleep(interval)
    end = {u["upstream"]: u["count"] for u in admin.telemetry()["upstreams"]}
    delta = {k: end.get(k, 0) - start.get(k, 0) for k in end}
    log(f"[feeder] จบ · {batches} ชุด {sent} ใบ · 429 {rejected} ครั้ง · ตัวนับเพิ่ม {delta}")
    return {"sent": sent, "batches": batches, "rejected": rejected, "delta": delta}


def self_test() -> int:
    import tempfile
    import fake_web
    with tempfile.TemporaryDirectory() as td:
        files = []
        for i in range(5):
            p = Path(td) / f"r{i}.jpg"
            p.write_bytes(b"\xff\xd8\xff" + bytes([i]) * 100)
            files.append(p)
        srv, base = fake_web.start()
        try:
            out = feed(base, files, duration=3.0, batch=3, target=4, interval=0.2, log=lambda *_: None)
        finally:
            srv.shutdown()
    assert out["sent"] >= 6 and out["batches"] >= 2, out
    assert all(v > 0 for v in out["delta"].values()) and len(out["delta"]) == 2, out
    print(f"[self-test] ส่ง {out['batches']} ชุด {out['sent']} ใบ · ตัวนับเพิ่ม {out['delta']} · OK")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--web", default=wc.DEFAULT_WEB)
    ap.add_argument("--hidden", type=Path, default=Path(os.environ.get("HIDDEN_EVAL_DIR", "hidden_eval")))
    ap.add_argument("--nonce", default=os.environ.get("NONCE", ""))
    ap.add_argument("--duration", type=float, default=60.0)
    ap.add_argument("--batch", type=int, default=6, help="ใบต่อชุด (1–30)")
    ap.add_argument("--target", type=int, default=16, help="ส่งชุดใหม่เมื่อ pending น้อยกว่าค่านี้")
    ap.add_argument("--interval", type=float, default=1.0)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args(argv)
    if a.self_test:
        return self_test()
    files = wc.order_files(a.hidden, a.nonce)
    if a.dry_run:
        print(f"[dry-run] web {a.web} · {len(files)} ภาพใน ORDER (แรก {files[0].name}) · {a.duration:.0f} s · "
              f"ชุดละ {a.batch} ใบเมื่อ pending < {a.target} · ตรวจทุก {a.interval} s")
        return 0
    feed(a.web, files, a.duration, a.batch, a.target, a.interval)
    return 0


if __name__ == "__main__":
    sys.exit(main())
