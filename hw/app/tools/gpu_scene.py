#!/usr/bin/env python3
"""ReceiptRush · อัดฉาก GPU 3 ไฟล์ (README ขั้นที่ 6) ด้วย Playwright (Python) → hw/evidence/gif/gpu-<scene>.gif

ฉาก (ทุกฉากเห็น build-stamp ที่ขอบล่าง: ป้ายเครื่อง · AI_MODE=gpu · commit · instance id · เวลา UTC):
  e2e       phase serve · ล็อกอิน staff1 → /submit เลือก 10 ภาพแรกของ ORDER → ส่ง → /results จนได้สถานะ
            → สลับเป็น admin1 → /telemetry (upstream 8001 และ 8002 สถานะ up) · ต่อด้วย make_e2e_md.py
  load      phase load (แบบที่ 3) · admin1 /telemetry ขณะ loadgen + web_feeder ทำงาน (ตัวนับทั้ง 2 กลุ่มเพิ่ม)
  failover  phase failover · admin1 /telemetry ช่วงวินาทีที่ 25–45 ของ failover.py (8002 เป็น down · 8001 ยังรับงาน)
            เริ่มสคริปต์นี้พร้อมกับ failover.py แล้วใส่ --delay 24 (รอก่อนเปิด browser)

GIF: 10 fps · กว้าง 960 px · ยาว ≤ 20 วินาที (คลิปดิบยาวกว่า → ตัดส่วนหัวก่อนหน้าแสดงผล แล้วเร่งความเร็วเท่าที่จำเป็น)
     · ≤ 3 MB (ลดจำนวนสี 128 → 96 → 64 → 48 · คง 10 fps) · วิดีโอดิบเก็บที่ --raw-dir (นอก repo)

  python3 hw/app/tools/gpu_scene.py --scene load --seconds 18
  NONCE=... python3 hw/app/tools/gpu_scene.py --scene e2e --hidden <hidden_eval>
  python3 hw/app/tools/gpu_scene.py --scene failover --delay 24 --seconds 21
  python3 hw/app/tools/gpu_scene.py --self-test        # เว็บจำลอง (fake_web.py) · อัดทั้ง 3 ฉากลง temp แล้วตรวจขนาด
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

sys.path.insert(0, str(Path(__file__).resolve().parent))
import webclient as wc  # noqa: E402

W, H = 960, 640
MAX_BYTES = 3 * 1024 * 1024
MAX_SEC = 20.0
FFMPEG = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
FFPROBE = shutil.which("ffprobe") or "/opt/homebrew/bin/ffprobe"
FINAL = {"OK", "WARN", "ALERT", "ERROR"}


def ui_login(page, user: str):
    """ล็อกอินผ่านหน้า /login (ให้เห็นในวิดีโอ) · ใช้รหัสผ่านทดสอบของ seed."""
    page.goto("/login")
    page.get_by_test_id("login-username").fill(user)
    page.get_by_test_id("login-password").fill(wc.PASSWORD)
    page.get_by_test_id("login-submit").click()
    page.wait_for_load_state("networkidle")


def api_login(page, user: str):
    """เปลี่ยนผู้ใช้ด้วย /api/login ของ context เดียวกัน (cookie ใช้ร่วมกับหน้าเว็บ) · ไม่เสียเวลาในวิดีโอ."""
    r = page.request.post("/api/login", data={"username": user, "password": wc.PASSWORD})
    if r.status != 200:
        raise SystemExit(f"login {user}: HTTP {r.status}")


def scene_e2e(page, files: list[Path], wait_s: float) -> float:
    api_login(page, "staff1")
    page.goto("/submit")
    t_show = time.monotonic()
    page.get_by_test_id("submit-files").set_input_files([str(f) for f in files])
    page.wait_for_timeout(600)
    page.get_by_test_id("submit-send").click()
    page.get_by_test_id("submit-ok").wait_for(state="visible", timeout=30_000)
    page.wait_for_timeout(800)
    api_login(page, "reviewer1")
    page.goto("/results")
    names = {f.name for f in files}
    deadline = time.monotonic() + wait_s
    while time.monotonic() < deadline:
        r = page.request.get("/api/results")
        rows = [x for x in r.json()["items"] if x.get("filename") in names]
        if len(rows) >= len(names) and all(x.get("status") in FINAL for x in rows):
            break
        page.wait_for_timeout(1000)
    page.reload()
    page.wait_for_timeout(2500)
    api_login(page, "admin1")
    page.goto("/telemetry")
    page.wait_for_timeout(4000)
    return t_show


def scene_telemetry(page, seconds: float) -> float:
    api_login(page, "admin1")
    page.goto("/telemetry")
    t_show = time.monotonic()
    page.wait_for_timeout(int(seconds * 1000))
    return t_show


def record(base: str, scene: str, out: Path, raw_dir: Path, seconds: float, delay: float,
           files: list[Path] | None, wait_s: float) -> Path:
    from playwright.sync_api import sync_playwright
    if delay > 0:
        print(f"[scene] รอ {delay:.0f} s ก่อนเริ่มอัด", flush=True)
        time.sleep(delay)
    raw_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        br = p.chromium.launch()
        ctx = br.new_context(base_url=base, viewport={"width": W, "height": H}, locale="th-TH",
                             record_video_dir=str(raw_dir), record_video_size={"width": W, "height": H})
        # ตรึง build-stamp ไว้ขอบล่างของจอตอนอัดเท่านั้น (ไม่แก้เว็บ) ให้เห็นในทุกเฟรม แม้ตารางผลยาวเกินจอ (README ขั้นที่ 6)
        ctx.add_init_script("""document.addEventListener('DOMContentLoaded', () => {
  const st = document.createElement('style');
  st.textContent = '[data-testid="build-stamp"]{position:fixed!important;left:0;right:0;bottom:0;z-index:2147483647;background:#fff}body{padding-bottom:34px}';
  document.head.appendChild(st);
});""")
        page = ctx.new_page()
        t_open = time.monotonic()
        t_show = scene_e2e(page, files or [], wait_s) if scene == "e2e" else scene_telemetry(page, seconds)
        ctx.close()
        video = Path(page.video.path())
        br.close()
    raw = raw_dir / f"gpu-{scene}.webm"
    video.replace(raw)
    to_gif(raw, out, trim_head=max(0.0, t_show - t_open - 0.3))
    return out


def probe_seconds(path: Path) -> float:
    out = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1",
                          str(path)], capture_output=True, text=True).stdout.strip()
    try:
        return float(out)
    except ValueError:
        return 0.0


def to_gif(raw: Path, out: Path, trim_head: float = 0.0) -> tuple[int, float, int]:
    dur = max(0.1, probe_seconds(raw) - trim_head)
    speed = min(1.0, (MAX_SEC - 0.5) / dur)
    out.parent.mkdir(parents=True, exist_ok=True)
    size = 0
    for colors in (128, 96, 64, 48):
        vf = (f"setpts={speed:.6f}*PTS,fps=10,scale={W}:-2:flags=lanczos,split[a][b];"
              f"[a]palettegen=max_colors={colors}:stats_mode=diff[p];"
              f"[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle")
        subprocess.run([FFMPEG, "-nostdin", "-v", "error", "-y", "-ss", f"{trim_head:.2f}", "-i", str(raw),
                        "-filter_complex", vf, "-t", str(MAX_SEC), "-loop", "0", str(out)], check=True)
        size = out.stat().st_size
        if size <= MAX_BYTES:
            break
        print(f"  {out.name}: {size} ไบต์ > 3 MB ที่ {colors} สี → ลดสี")
    gdur = probe_seconds(out)
    print(f"[scene] {out} · {size} ไบต์ · {gdur:.1f} s · เร่ง x{1 / speed:.2f} · ตัดหัว {trim_head:.1f} s")
    if size > MAX_BYTES or gdur > MAX_SEC + 0.05:
        print("WARNING: GIF เกินเพดาน (3 MB / 20 s)", file=sys.stderr)
    return size, gdur, colors


def self_test() -> int:
    import fake_web
    with tempfile.TemporaryDirectory() as td:
        d = Path(td)
        files = []
        for i in range(10):
            f = d / f"id{i:02d}.jpg"
            subprocess.run([FFMPEG, "-v", "error", "-f", "lavfi", "-i", f"color=c=0x{i * 20:02x}8080:s=64x64", "-frames:v",
                            "1", str(f)], check=True)
            files.append(f)
        srv, base = fake_web.start(down_after=4.0)
        try:
            for scene, sec in (("e2e", 0), ("load", 6), ("failover", 6)):
                out = d / "gif" / f"gpu-{scene}.gif"
                record(base, scene, out, d / "raw", sec, 0, files, wait_s=10)
                size, dur = out.stat().st_size, probe_seconds(out)
                assert 0 < size <= MAX_BYTES and 0 < dur <= MAX_SEC + 0.05, (scene, size, dur)
                w = subprocess.run([FFPROBE, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width",
                                    "-of", "csv=p=0", str(out)], capture_output=True, text=True).stdout.strip()
                assert w == str(W), w
        finally:
            srv.shutdown()
    print("[self-test] อัด e2e · load · failover กับเว็บจำลอง · GIF กว้าง 960 · ≤ 3 MB · ≤ 20 s · OK")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--scene", choices=["e2e", "load", "failover"])
    ap.add_argument("--web", default=wc.DEFAULT_WEB)
    ap.add_argument("--seconds", type=float, default=18.0, help="ความยาวที่อัดหน้า /telemetry (load · failover)")
    ap.add_argument("--delay", type=float, default=0.0, help="รอก่อนเปิด browser (failover: 24)")
    ap.add_argument("--hidden", type=Path, default=Path(os.environ.get("HIDDEN_EVAL_DIR", "hidden_eval")))
    ap.add_argument("--nonce", default=os.environ.get("NONCE", ""))
    ap.add_argument("--wait", type=float, default=60.0, help="e2e: รอสถานะสุดท้ายนานสุด (วินาที)")
    ap.add_argument("--out", type=Path, help="ค่าเริ่มต้น hw/evidence/gif/gpu-<scene>.gif")
    ap.add_argument("--raw-dir", type=Path, default=Path(os.environ.get("SCENE_RAW_DIR",
                                                                         Path.home() / "hw-local" / "scene-raw")))
    ap.add_argument("--from-raw", type=Path, help="แปลงวิดีโอดิบที่อัดไว้แล้วเป็น GIF อย่างเดียว")
    ap.add_argument("--trim-head", type=float, default=0.0)
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args(argv)
    if a.self_test:
        return self_test()
    if not a.scene:
        ap.error("ต้องใส่ --scene")
    out = a.out or wc.APP.parent / "evidence" / "gif" / f"gpu-{a.scene}.gif"
    if a.from_raw:
        to_gif(a.from_raw, out, a.trim_head)
        return 0
    files = wc.order_files(a.hidden, a.nonce)[:10] if a.scene == "e2e" else None
    record(a.web, a.scene, out, a.raw_dir, a.seconds, a.delay, files, a.wait)
    return 0


if __name__ == "__main__":
    sys.exit(main())
