#!/usr/bin/env python3
"""ReceiptRush · vast_backcheck.mp4 (README ขั้นที่ 7 ข้อ 4 · ภายใน 60 นาทีหลังลบเครื่อง · E1c)

วิดีโอต่อเนื่อง 1 ไฟล์ ≤ 60 วินาที 1280 × 720 H.264 ≤ 10 MB:
  หน้า Billing ของ Vast.ai (เลื่อนไปที่แถวของ instance ป้ายเครื่องนี้ · กรอบสีเน้น · เวลาเริ่ม เวลาจบ ยอด)
  → หน้า Instances ที่ว่าง · มุมขวาบนมีนาฬิกา UTC (เดินทุกวินาที) + nonce + ป้ายเครื่อง ตลอดคลิป
เบลอ: อีเมล · สตริงที่หน้าตาเหมือน API key · ยอดเงินคงเหลือ/เครดิต (ยอดของแถว instance ไม่เบลอ เพราะต้องเห็น)
storage state: ไฟล์ของตัวเองนอก repository (ค่าเริ่มต้น ~/.config/receiptrush/vast_state.json เหมือน dashboard/capture.py
  · สร้างด้วย `python3 hw/app/dashboard/capture.py --login`) · สคริปต์ไม่เขียน storage state และไม่พิมพ์ค่าใด ๆ ของมัน

  python3 hw/app/tools/vast_backcheck.py --instance-id 12345678 --out <evidence clone>/evidence/live/vast_backcheck.mp4
  python3 hw/app/tools/vast_backcheck.py --self-test     # หน้า Vast.ai จำลอง (page.route) ไม่ออกเน็ต ตรวจเบลอ ความยาว ขนาด
ต้องมี: pip install playwright && python3 -m playwright install chromium · ffmpeg
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

TAG = "hw-56b-y7d6wx"
W, H = 1280, 720
MAX_SEC, MAX_BYTES = 60.0, 10 * 1024 * 1024
BILLING_URL = "https://cloud.vast.ai/billing/"
INSTANCES_URL = "https://cloud.vast.ai/instances/"
FFMPEG = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
FFPROBE = shutil.which("ffprobe") or "/opt/homebrew/bin/ffprobe"

OVERLAY_JS = r"""
(args) => {
  const [nonce, tag] = args;
  if (!document.getElementById('rr-overlay')) {
    const st = document.createElement('style');
    st.textContent = `.rr-blur{filter:blur(8px)!important}
      #rr-overlay{position:fixed;top:8px;right:8px;z-index:2147483647;background:rgba(0,0,0,.78);color:#fff;
      font:600 15px/1.35 ui-monospace,Menlo,monospace;padding:6px 10px;border-radius:6px;pointer-events:none}
      .rr-hl{outline:4px solid #ff9800!important;outline-offset:2px;background:rgba(255,235,59,.25)!important}`;
    document.documentElement.appendChild(st);
    const d = document.createElement('div');
    d.id = 'rr-overlay';
    document.documentElement.appendChild(d);
    const tick = () => { d.textContent = new Date().toISOString().replace(/\.\d+Z$/, 'Z') + ' UTC · nonce ' + nonce + ' · ' + tag; };
    tick(); setInterval(tick, 250);
  }
  const email = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
  const key = /\b[A-Za-z0-9_-]{32,}\b/;
  const money = /\$\s?-?\d[\d,]*(\.\d+)?/;
  const balanceWord = /(balance|credit|คงเหลือ)/i;
  let n = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const hits = [];
  while (walker.nextNode()) {
    const t = walker.currentNode.nodeValue || '';
    const el = walker.currentNode.parentElement;
    if (!t.trim() || !el || el.closest('#rr-overlay')) continue;
    const ctx = (el.parentElement ? el.parentElement.textContent : t) || t;
    if (email.test(t) || key.test(t) || (money.test(t) && balanceWord.test(ctx) && ctx.length < 120)) hits.push(el);
  }
  for (const e of hits) { if (!e.classList.contains('rr-blur')) { e.classList.add('rr-blur'); n++; } }
  document.querySelectorAll('input').forEach(i => { if (email.test(i.value) || key.test(i.value)) { i.classList.add('rr-blur'); n++; } });
  return document.querySelectorAll('.rr-blur').length;   // ทั้งหมดที่เบลออยู่ (รวมที่ init script เบลอไปแล้ว)
}
"""

HIGHLIGHT_JS = r"""
(needles) => {
  const rows = [...document.querySelectorAll('tr, [role=row], li, div')].filter(e =>
    needles.some(s => s && (e.textContent || '').includes(s)) && (e.textContent || '').length < 600);
  rows.sort((a, b) => (a.textContent || '').length - (b.textContent || '').length);
  const r = rows[0];
  if (!r) return false;
  r.classList.add('rr-hl');
  r.scrollIntoView({block: 'center'});
  return true;
}
"""


def hold(page, seconds: float, nonce: str):
    """เรียกซ้ำระหว่างรอ เพื่อเบลอสิ่งที่โหลดมาทีหลัง."""
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        page.evaluate(OVERLAY_JS, [nonce, TAG])
        page.wait_for_timeout(500)


def record(out: Path, instance_id: str, nonce: str, state: Path | None, raw_dir: Path,
           billing_s: float, instances_s: float, route=None) -> dict:
    from playwright.sync_api import sync_playwright
    raw_dir.mkdir(parents=True, exist_ok=True)
    info = {}
    with sync_playwright() as p:
        br = p.chromium.launch()
        kw = {"viewport": {"width": W, "height": H}, "record_video_dir": str(raw_dir),
              "record_video_size": {"width": W, "height": H}}
        if state:
            kw["storage_state"] = str(state)
        ctx = br.new_context(**kw)
        if route:
            ctx.route("https://cloud.vast.ai/**", route)
        page = ctx.new_page()
        page.add_init_script(f"window.addEventListener('DOMContentLoaded', () => ({OVERLAY_JS})({[nonce, TAG]!r}))")
        page.goto(BILLING_URL, wait_until="domcontentloaded")
        page.wait_for_timeout(2500)
        info["blurred_billing"] = page.evaluate(OVERLAY_JS, [nonce, TAG])
        info["row_found"] = page.evaluate(HIGHLIGHT_JS, [instance_id, TAG])
        if not info["row_found"]:
            print(f"WARNING: ไม่เห็น {instance_id} / {TAG} ในหน้า Billing (เลื่อนหรือเปลี่ยนแท็บเองไม่ได้ในวิดีโอนี้)",
                  file=sys.stderr)
        hold(page, billing_s, nonce)
        info["row_blurred"] = page.evaluate("() => !!document.querySelector('.rr-hl .rr-blur, .rr-hl.rr-blur')")
        page.goto(INSTANCES_URL, wait_until="domcontentloaded")
        page.wait_for_timeout(2500)
        info["blurred_instances"] = page.evaluate(OVERLAY_JS, [nonce, TAG])
        hold(page, instances_s, nonce)
        info["instances_text_has_tag"] = TAG in (page.inner_text("body") or "")
        ctx.close()
        video = Path(page.video.path())
        br.close()
    if info["instances_text_has_tag"]:
        print(f"WARNING: หน้า Instances ยังมี {TAG} (เครื่องยังไม่ถูกลบ?)", file=sys.stderr)
    info.update(to_mp4(video, out))
    video.unlink(missing_ok=True)
    return info


def probe(path: Path) -> float:
    o = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1",
                        str(path)], capture_output=True, text=True).stdout.strip()
    try:
        return float(o)
    except ValueError:
        return 0.0


def to_mp4(raw: Path, out: Path) -> dict:
    out.parent.mkdir(parents=True, exist_ok=True)
    for crf in (28, 32, 36):
        subprocess.run([FFMPEG, "-nostdin", "-v", "error", "-y", "-i", str(raw), "-t", str(MAX_SEC - 0.5),
                        "-vf", f"scale={W}:{H}", "-c:v", "libx264", "-crf", str(crf), "-preset", "slow",
                        "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", str(out)], check=True)
        if out.stat().st_size <= MAX_BYTES:
            break
    res = {"mp4": str(out), "bytes": out.stat().st_size, "seconds": round(probe(out), 2), "crf": crf}
    print(f"[backcheck] {out} · {res['bytes']} ไบต์ · {res['seconds']} s · crf {crf}")
    return res


FAKE_BILLING = f"""<!doctype html><html><body style="font-family:sans-serif">
<header>signed in as <span>someone@example.com</span> · <span>Balance: <b>$123.45</b></span> ·
<code>abcdefghijklmnopqrstuvwxyz0123456789ABCD</code></header>
<h1>Billing</h1><table border=1>{''.join(f'<tr><td>{9000000 + i}</td><td>other</td><td>$0.{i:02d}</td></tr>' for i in range(40))}
<tr><td>12345678</td><td>{TAG}</td><td>2026-12-20 08:00</td><td>2026-12-20 11:00</td><td>$2.1300</td></tr></table></body></html>"""
FAKE_INSTANCES = """<!doctype html><html><body style="font-family:sans-serif"><header>someone@example.com</header>
<h1>Instances</h1><p>You have no instances.</p></body></html>"""


def self_test() -> int:
    def route(r):
        body = FAKE_BILLING if "/billing" in r.request.url else FAKE_INSTANCES
        r.fulfill(status=200, content_type="text/html", body=body)
    with tempfile.TemporaryDirectory() as td:
        out = Path(td) / "vast_backcheck.mp4"
        info = record(out, "12345678", "y7d6wx691lnm", None, Path(td) / "raw", 4, 3, route=route)
        assert info["row_found"], info
        assert info["blurred_billing"] >= 3, info          # email · balance · key
        assert info["blurred_instances"] >= 1, info
        assert not info["instances_text_has_tag"] and not info["row_blurred"], info
        assert 0 < info["seconds"] <= MAX_SEC and info["bytes"] <= MAX_BYTES, info
        w = subprocess.run([FFPROBE, "-v", "error", "-select_streams", "v:0", "-show_entries",
                            "stream=width,height,codec_name", "-of", "csv=p=0", str(out)],
                           capture_output=True, text=True).stdout.strip()
        assert w == "h264,1280,720", w
        frame = Path(td) / "f.png"
        subprocess.run([FFMPEG, "-v", "error", "-y", "-ss", "3", "-i", str(out), "-frames:v", "1", str(frame)], check=True)
        print(f"[self-test] {info} · {w} · OK")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--instance-id", default=os.environ.get("VAST_INSTANCE_ID", ""))
    ap.add_argument("--nonce", default=os.environ.get("NONCE", "y7d6wx691lnm"))
    ap.add_argument("--state", type=Path, default=Path(os.environ.get(
        "VAST_STORAGE_STATE", Path.home() / ".config" / "receiptrush" / "vast_state.json")))
    ap.add_argument("--out", type=Path, default=Path.home() / "hw-local" / "vast_backcheck.mp4")
    ap.add_argument("--raw-dir", type=Path, default=Path.home() / "hw-local" / "backcheck-raw")
    ap.add_argument("--billing-seconds", type=float, default=22.0)
    ap.add_argument("--instances-seconds", type=float, default=14.0)
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args(argv)
    if a.self_test:
        return self_test()
    if not a.instance_id:
        ap.error("ต้องใส่ --instance-id (หรือ env VAST_INSTANCE_ID)")
    if not a.state.exists():
        ap.error(f"ไม่พบ storage state {a.state} · สร้างด้วย dashboard/capture.py --login")
    repo = Path(__file__).resolve().parents[3]
    if repo in a.state.resolve().parents:
        ap.error("storage state ต้องอยู่นอก repository")
    if a.billing_seconds + a.instances_seconds + 8 > MAX_SEC:
        ap.error("รวมเวลาเกิน 60 วินาที")
    info = record(a.out, a.instance_id, a.nonce, a.state, a.raw_dir, a.billing_seconds, a.instances_seconds)
    print(info)
    return 0 if info["row_found"] and not info["instances_text_has_tag"] else 1


if __name__ == "__main__":
    sys.exit(main())
