#!/usr/bin/env python3
"""Live Training Dashboard · Playwright capture (runs on OUR machine) · HOMEWORK-README ขั้นที่ 4.

Every 20 s (fixed schedule, no drift):
  1. reload https://cloud.vast.ai/instances/ with our own storage state, inject the blur CSS/JS (email, account
     balance, API keys) BEFORE the shot, save it to dashboard/static/vast.jpg (panel 1 of the dashboard)
  2. screenshot the dashboard page at 1280 × 720 · JPEG quality 70 · frames/<phase>_0001.jpg, _0002.jpg, …
     (phase read from the page = ~/hw/PHASE on the rented machine · only train and eval are captured)
  3. copy the frame at once to the rented machine: ~/evidence/evidence/live/timelapse/frames/ (scp, background)

  pip install playwright && playwright install chromium
  python3 dashboard/capture.py --login                       # once: log in to Vast.ai by hand, saves storage state
  python3 dashboard/capture.py --ssh root@<host> --ssh-port <port> [--ssh-key ~/.ssh/id_ed25519]
  python3 dashboard/capture.py --once --phase train --no-upload   # one frame, for a layout check
env: VAST_STORAGE_STATE (default ~/.config/receiptrush/vast_state.json · never commit it) · DASHBOARD_URL
"""
from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
INTERVAL_S = 20.0
VIEWPORT = {"width": 1280, "height": 720}
JPEG_QUALITY = 70
FRAME_CAP_BYTES = 150 * 1024
VAST_URL = "https://cloud.vast.ai/instances/"
REMOTE_FRAMES = "~/evidence/evidence/live/timelapse/frames/"
PHASES = ("train", "eval")
VAST_LABEL = os.environ.get("STUDENT_TAG", "hw-56b-y7d6wx")

# Blur rules: known account widgets by selector, plus a text scan (emails · balances that are not $/hr ·
# long key-like strings) so a changed Vast.ai layout still gets blurred. The $/hr price of the instance stays visible.
BLUR_CSS = """
.rr-blur, [data-testid*="email" i], [class*="email" i], [class*="balance" i], [class*="credit" i],
[class*="api-key" i], [class*="apikey" i], [class*="account-menu" i], input[type="password"]
{ filter: blur(7px) !important; }
"""
BLUR_JS = r"""
() => {
  const email = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
  const key = /\b[A-Za-z0-9_-]{32,}\b/;
  const money = /\$\s?\d[\d,]*(\.\d+)?/;
  const perHour = /\/\s?(hr|h|hour)\b/i;
  const balanceWord = /(balance|credit)/i;
  let n = 0;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const hits = [];
  while (walker.nextNode()) {
    const t = walker.currentNode.nodeValue || "";
    if (!t.trim()) continue;
    const elx = walker.currentNode.parentElement;
    if (!elx) continue;
    const ctx = (elx.parentElement ? elx.parentElement.textContent : t) || t;
    if (email.test(t) || key.test(t) ||
        (money.test(t) && !perHour.test(t) && !perHour.test(ctx)) ||
        (balanceWord.test(t) && money.test(ctx))) hits.push(elx);
  }
  for (const e of hits) { e.classList.add("rr-blur"); n++; }
  document.querySelectorAll("input").forEach(i => { if (email.test(i.value) || key.test(i.value)) { i.classList.add("rr-blur"); n++; } });
  return n;
}
"""


def utc() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def next_index(frames: Path, phase: str) -> int:
    nums = [int(m.group(1)) for p in frames.glob(f"{phase}_*.jpg") if (m := re.match(rf"{phase}_(\d{{4}})\.jpg$", p.name))]
    return max(nums or [0]) + 1


def upload(path: Path, args) -> None:
    key = ["-i", str(Path(args.ssh_key).expanduser()), "-o", "IdentitiesOnly=yes"] if args.ssh_key else []
    if not getattr(args, "_remote_dir_ok", False):   # scp to a missing folder fails (found on the rental day)
        r = subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-p", str(args.ssh_port), *key,
                            args.ssh, f"mkdir -p {REMOTE_FRAMES}"], capture_output=True, text=True)
        args._remote_dir_ok = r.returncode == 0
    cmd = ["scp", "-q", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-P", str(args.ssh_port), *key]
    cmd += [str(path), f"{args.ssh}:{REMOTE_FRAMES}"]
    t = time.time()
    r = subprocess.run(cmd, capture_output=True, text=True)
    dt = time.time() - t
    if r.returncode != 0:
        print(f"  upload FAILED {path.name}: {r.stderr.strip()[:200]}", file=sys.stderr)
    elif dt > 30:
        print(f"  warning: upload of {path.name} took {dt:.0f}s (frames later than 60 s are out of the chain)", file=sys.stderr)


def login(args) -> int:
    from playwright.sync_api import sync_playwright
    state = Path(args.storage_state).expanduser()
    state.parent.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(headless=False)
        ctx = b.new_context(viewport=VIEWPORT)
        page = ctx.new_page()
        page.goto(VAST_URL)
        input("log in to Vast.ai in the browser window, open the Instances page, then press Enter here… ")
        ctx.storage_state(path=str(state))
        os.chmod(state, 0o600)
        b.close()
    print(f"storage state saved to {state} (keep it out of git)")
    return 0


def capture_vast(page, out: Path) -> int:
    page.reload(wait_until="domcontentloaded")
    try:
        page.wait_for_load_state("networkidle", timeout=8000)
    except Exception:
        pass
    try:                                          # show only this track's instance (label tab "hw-56b-… (1)")
        page.get_by_text(re.compile(r"^\s*" + re.escape(VAST_LABEL) + r"\s*\(\d+\)\s*$")).first.click(timeout=4000)
        page.wait_for_timeout(500)
    except Exception:
        pass
    page.add_style_tag(content=BLUR_CSS)
    n = page.evaluate(BLUR_JS)
    page.wait_for_timeout(300)                    # let the blur paint before the shot
    tmp = out.with_suffix(".tmp.jpg")
    page.screenshot(path=str(tmp), type="jpeg", quality=80)
    os.replace(tmp, out)
    return n


def run(args) -> int:
    from playwright.sync_api import sync_playwright
    frames = Path(args.frames_dir).expanduser()
    frames.mkdir(parents=True, exist_ok=True)
    static = HERE / "static"
    static.mkdir(exist_ok=True)
    state = Path(args.storage_state).expanduser()
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=not args.headed)
        dash_ctx = browser.new_context(viewport=VIEWPORT, device_scale_factor=1)
        dash = dash_ctx.new_page()
        dash.goto(args.dashboard_url, wait_until="load")
        vast = None
        if not args.no_vast:
            if not state.exists():
                print(f"{state} not found · run --login first (or --no-vast)", file=sys.stderr)
                return 2
            vctx = browser.new_context(viewport=VIEWPORT, storage_state=str(state))
            vctx.add_init_script(f"document.addEventListener('DOMContentLoaded', () => {{"
                                 f"const s=document.createElement('style');s.textContent={BLUR_CSS!r};"
                                 f"document.head.appendChild(s);}});")
            vast = vctx.new_page()
            vast.goto(VAST_URL, wait_until="domcontentloaded")
        t_next = time.time()
        shots = 0
        while True:
            try:
                if vast is not None:
                    n = capture_vast(vast, static / "vast.jpg")
                    dash.evaluate("refreshVast()")
                dash.wait_for_timeout(1200)       # dashboard poll + image reload
                phase = args.phase or (dash.text_content("#phase") or "").strip()
                if phase in PHASES:
                    idx = next_index(frames, phase)
                    path = frames / f"{phase}_{idx:04d}.jpg"
                    dash.screenshot(path=str(path), type="jpeg", quality=JPEG_QUALITY, clip={"x": 0, "y": 0, **VIEWPORT})
                    size = path.stat().st_size
                    shots += 1
                    print(f"{utc()} {path.name} {size // 1024} KB" + (f" · blurred {n} nodes" if vast is not None else "")
                          + ("  ⚠ over 150 KB" if size > FRAME_CAP_BYTES else ""), flush=True)
                    if not args.no_upload:
                        threading.Thread(target=upload, args=(path, args), daemon=True).start()
                else:
                    print(f"{utc()} phase {phase!r}: no frame (only {PHASES})", flush=True)
            except Exception as e:                # keep the 20 s rhythm even if one shot fails
                print(f"{utc()} capture error: {e}", file=sys.stderr)
            if args.once:
                time.sleep(3 if not args.no_upload else 0)
                break
            t_next += INTERVAL_S
            time.sleep(max(0.0, t_next - time.time()))
        browser.close()
    return 0


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dashboard-url", default=os.environ.get("DASHBOARD_URL", "http://127.0.0.1:8095/"))
    ap.add_argument("--storage-state", default=os.environ.get("VAST_STORAGE_STATE", "~/.config/receiptrush/vast_state.json"))
    ap.add_argument("--frames-dir", default=str(HERE / "frames"))
    ap.add_argument("--phase", choices=PHASES, default=None, help="force the frame prefix (default: phase on the page)")
    ap.add_argument("--ssh", default=os.environ.get("RENTED_SSH"), help="user@host of the rented machine")
    ap.add_argument("--ssh-port", type=int, default=int(os.environ.get("RENTED_SSH_PORT", "22")))
    ap.add_argument("--ssh-key", default=os.environ.get("RENTED_SSH_KEY"))
    ap.add_argument("--no-upload", action="store_true")
    ap.add_argument("--no-vast", action="store_true", help="skip the Vast.ai page (layout tests only)")
    ap.add_argument("--headed", action="store_true")
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--login", action="store_true")
    a = ap.parse_args(argv)
    if not a.login and not a.no_upload and not a.ssh:
        ap.error("--ssh user@host is required to copy frames to the rented machine (or --no-upload)")
    return a


if __name__ == "__main__":
    args = parse_args()
    sys.exit(login(args) if args.login else run(args))
