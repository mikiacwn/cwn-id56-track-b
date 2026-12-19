"""ReceiptRush · ตัวเรียก API ของเว็บบนเครื่องเรา (standard library) · ใช้ร่วมกันโดย web_feeder.py · make_e2e_md.py · gpu_scene.py

บัญชีเป็นบัญชีทดสอบที่ seed ไว้ในเว็บ (hw/test/e2e/helpers/env.ts) · รหัสผ่านอ่านจาก env HW_PASSWORD (ค่าเริ่มต้นของ seed)
"""
from __future__ import annotations

import hashlib
import json
import mimetypes
import os
import sys
import urllib.error
import urllib.request
import uuid
from http.cookiejar import CookieJar
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP / "ai" / "eval"))
sys.path.insert(0, str(APP / "ai" / "train"))

DEFAULT_WEB = os.environ.get("WEB_URL", "http://127.0.0.1:3430")
PASSWORD = os.environ.get("HW_PASSWORD", "Hw-test-pass")


class Web:
    def __init__(self, base: str = DEFAULT_WEB, timeout: float = 30.0):
        self.base = base.rstrip("/")
        self.timeout = timeout
        self.jar = CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def call(self, method: str, path: str, body: bytes | None = None, headers: dict | None = None):
        req = urllib.request.Request(self.base + path, data=body, method=method, headers=headers or {})
        try:
            with self.op.open(req, timeout=self.timeout) as r:
                return r.status, dict(r.headers), r.read()
        except urllib.error.HTTPError as e:
            return e.code, dict(e.headers), e.read()

    def login(self, user: str, password: str = PASSWORD) -> "Web":
        st, _, data = self.call("POST", "/api/login", json.dumps({"username": user, "password": password}).encode(),
                                {"Content-Type": "application/json"})
        if st != 200:
            raise SystemExit(f"login {user}: HTTP {st} {data[:200]!r}")
        return self

    def submit(self, files: list[Path], urgent: bool = False) -> tuple[int, dict, dict]:
        boundary = "----rr" + uuid.uuid4().hex
        parts = []
        for f in files:
            ctype = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
            parts.append((f'--{boundary}\r\nContent-Disposition: form-data; name="files"; filename="{f.name}"\r\n'
                          f"Content-Type: {ctype}\r\n\r\n").encode() + f.read_bytes() + b"\r\n")
        if urgent:
            parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="urgent"\r\n\r\n1\r\n'.encode())
        body = b"".join(parts) + f"--{boundary}--\r\n".encode()
        st, h, data = self.call("POST", "/api/batches", body, {"Content-Type": f"multipart/form-data; boundary={boundary}"})
        try:
            js = json.loads(data or b"{}")
        except json.JSONDecodeError:
            js = {"raw": data[:200].decode("utf-8", "replace")}
        return st, h, js

    def results(self) -> list[dict]:
        st, _, data = self.call("GET", "/api/results")
        if st != 200:
            raise SystemExit(f"/api/results: HTTP {st}")
        return json.loads(data)["items"]

    def telemetry(self) -> dict:
        st, _, data = self.call("GET", "/api/telemetry")
        if st != 200:
            raise SystemExit(f"/api/telemetry: HTTP {st}")
        return json.loads(data)

    def test_reset(self, key: str) -> int:
        return self.call("POST", "/api/test/reset", b"", {"X-Test-Key": key})[0]


def order_files(hidden_dir: Path, nonce: str) -> list[Path]:
    """ภาพของชุดวัดผลลับเรียงตาม ORDER (ตรวจ nonce และ sha256 เหมือน eval_hidden.py)."""
    import eval_hidden as eh
    eh.check_nonce(nonce)
    return [Path(r["image_path"]) for r in eh.load_hidden(Path(hidden_dir), nonce)]


def sha_short(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()[:8]
