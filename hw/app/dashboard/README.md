# Live Training Dashboard (B12)

This is the 1280 × 720 page with 4 panels (HOMEWORK-README ขั้นที่ 4): Vast.ai Instances (blurred) · nvidia-smi · train/val loss + val total_exact_pct · eval progress. The UTC clock, nonce, evidence sha and `phase` are shown in the top bar.

| File | Runs on | Role |
|---|---|---|
| `remote_agent.py` | rented machine | `GET 127.0.0.1:8090/state`: nvidia-smi (every 2 s or less), `train-log.csv`, `val-log.csv`, `quality/*predictions.jsonl`, `~/hw/PHASE`, `git -C ~/evidence` sha |
| `server.py` | our machine | serves `index.html` and `static/vast.jpg`, and proxies `/api/state` through the SSH tunnel (`--demo` = fake data) |
| `index.html` | browser | the dashboard: it polls every 2 s and has a single y-axis per chart (loss and metric are separate charts) |
| `capture.py` | our machine | Playwright, every 20 s: Vast.ai page with blur → `static/vast.jpg` · dashboard → `frames/<phase>_NNNN.jpg` (JPEG q70, 1280 px) · `scp` to `~/evidence/evidence/live/timelapse/frames/` |

```bash
# rented machine
NONCE=... HW_DIR=/root/hw nohup python3 app/dashboard/remote_agent.py > ~/dash_agent.log 2>&1 &
# our machine
ssh -N -L 8090:127.0.0.1:8090 -p <port> root@<host> &
python3 dashboard/server.py &                       # http://127.0.0.1:8095/
python3 dashboard/capture.py --login                # once (storage state, never committed)
python3 dashboard/capture.py --ssh root@<host> --ssh-port <port>
# rented machine, before teardown
cd ~/evidence/evidence/live/timelapse && ffmpeg -framerate 1 -i frames/train_%04d.jpg -vf scale=1280:-2 -c:v libx264 -crf 28 -preset slow -pix_fmt yuv420p train.mp4
```
