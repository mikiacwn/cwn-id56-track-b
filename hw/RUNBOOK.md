# RUNBOOK · ระยะ M · C · E บนเครื่องที่เช่า (แทร็ก B · โจทย์ 8 ReceiptRush · ผู้สอบ 56)

ป้ายเครื่อง `hw-56b-y7d6wx` · SEED `2029947805` · nonce `y7d6wx691lnm` · เช่า **2× RTX 4090 ครั้งเดียว** · กำหนดส่ง **อาทิตย์ 20 ธ.ค. 2026 18:00 น. (11:00 UTC)**

> เช่าได้ครั้งเดียว: ทำตามลำดับ ห้ามข้ามขั้น · ทุกคำสั่งคัดลอกไปวางได้ · `<...>` = ค่าที่ต้องใส่เอง
> ความลับ (`GH_EVIDENCE_TOKEN` · `AI_API_KEY` · storage state ของ Vast.ai) พิมพ์ใน shell หรืออยู่นอก repository เท่านั้น ห้ามเขียนลงไฟล์ใน repository · `~/hw/results` · `~/evidence`

## 0. เส้นเวลา

| เมื่อ | ทำอะไร | ใช้เวลา (ประมาณ) |
|---|---|---|
| ก่อนวันเช่า | ขั้น 1 ทั้งหมด (ซ้อมบนเครื่องเรา · push `main` · token · storage state) | 1 ชม. |
| เช่า (ช้าสุดเริ่ม 20 ธ.ค. 08:00 น.) | setup 25 นาที → train ≈ 20 นาที (เพดาน 55) → serve/eval ≈ 30 นาที → C1 10 นาที → load ≈ 45 นาที → failover 5 นาที → teardown 15 นาที | ≈ 2.5–3 ชม. · ≈ 2–3 USD |
| ภายใน 60 นาทีหลังลบเครื่อง | `vast_backcheck.mp4` | 5 นาที |
| **1–24 ชม.** หลังลบเครื่อง | `vast_billing.csv` → `cost.md` → push `evidence-live` → tag `hw-final` + Release | 30 นาที |

ลบเครื่องให้เสร็จ **ไม่ช้ากว่า 20 ธ.ค. 15:30 น. (08:30 UTC)** เพื่อให้มีเวลารอบิล ≥ 1 ชม. ก่อน 18:00 น. · เช่าวันที่ 19 ธ.ค. ได้จะปลอดภัยกว่า

พอร์ตบนเครื่องเรา: เว็บแทร็ก B ใช้ 3430 (และ nginx จำลอง 8080) ชนกับ stack ของแทร็ก A · **ก่อนขั้น C1 ให้หยุด stack ของแทร็ก A เอง** (`docker compose stop` ในโฟลเดอร์ของแทร็ก A) · RUNBOOK นี้เปิดเฉพาะ `db` + `web` ของแทร็ก B (`--no-deps`) จึงไม่จับพอร์ต 8080

## 1. ก่อนเช่า (เครื่องเรา)

```bash
cd ~/Documents/CWN-muti/Home-workMiki/cwn-id56-track-b
# 1.1 ซ้อมทุกสคริปต์ (ไม่ใช้ GPU · ไม่ใช้ docker) — ต้องผ่านทั้งหมด
python3 hw/app/ai/train/prepare_data.py --dry-run
python3 hw/app/ai/train/train_lora.py --dry-run          # ดูบรรทัด estimate: 2 epochs ต้องจบก่อน 27.5 นาที
WORLD_SIZE=2 python3 hw/app/ai/train/train_lora.py --dry-run | grep estimate
python3 hw/app/ai/eval/eval_val.py --dry-run && python3 hw/app/ai/eval/eval_hidden.py --dry-run
python3 hw/app/ai/loadgen/loadgen.py --self-test && python3 hw/app/ai/loadgen/failover.py --self-test
for t in check_results vast_evidence make_reports web_feeder make_e2e_md; do python3 hw/app/tools/$t.py --self-test; done
python3 hw/app/ai/train/plot_curves.py --self-test       # ต้องมี matplotlib
python3 hw/app/tools/gpu_scene.py --self-test && python3 hw/app/tools/vast_backcheck.py --self-test   # ต้องมี playwright + ffmpeg
bash -n hw/app/ai/serve/*.sh

# 1.2 ชุดวัดผลลับ (นอก repository)
mkdir -p ~/hw-local && unzip -o <t0_kit>/hidden_eval/hidden_eval_p08_receiptrush.zip -d ~/hw-local
export NONCE=y7d6wx691lnm HIDDEN_EVAL_DIR=~/hw-local/hidden_eval
python3 hw/app/tools/make_e2e_md.py --dry-run --hidden $HIDDEN_EVAL_DIR    # 10 แรกของ ORDER (ต้องเริ่มด้วย 59bdc67b.jpg)

# 1.3 recorder: ตรวจ sha256 ตามที่ผู้สอนประกาศ (ห้ามแก้ไฟล์)
shasum -a 256 <t0_kit>/recorder.py       # 954d3c36…4f3a

# 1.4 commit + push main (รหัส commit นี้จะอยู่ใน build-stamp และเป็นโค้ดที่ clone ขึ้นเครื่องที่เช่า)
git status && git push origin main
git ls-remote origin evidence-live        # มีแล้ว (สร้างในระยะ A) · ไฟล์ evidence/live/TAG = hw-56b-y7d6wx

# 1.5 token: GitHub → Settings → Developer settings → Fine-grained tokens → Generate
#     ชื่อ hw-evidence-56b · 7 วัน · Only select repositories: cwn-id56-track-b · Contents: Read and write
#     เก็บค่าไว้ใน password manager / .env นอก git (ไม่วางในไฟล์ของ repository)

# 1.6 storage state ของ Vast.ai (ล็อกอินเองครั้งเดียว · อยู่ที่ ~/.config/receiptrush/vast_state.json · ห้าม commit/ห้ามขึ้นเครื่องที่เช่า)
python3 hw/app/dashboard/capture.py --login
```

## 2. เช่าเครื่อง + เปิด recorder (phase `setup`)

**เครื่องเรา** (ใช้สกิล `vastai`):

```bash
vastai search offers 'num_gpus=2 gpu_name=RTX_4090 reliability>0.98 inet_down>500 disk_space>=80 direct_port_count>=2' -o 'dph_total'
vastai create instance <offer_id> --image pytorch/pytorch:2.5.1-cuda12.4-cudnn9-runtime --disk 80 \
  --label hw-56b-y7d6wx --ssh --direct --env '-p 8080:8080 -p 8090:8090'
export VAST_INSTANCE_ID=<id>
vastai show instance $VAST_INSTANCE_ID --raw | python3 hw/app/tools/vast_evidence.py strip - ~/hw-local/vast_instance_start.json
vastai ssh-url $VAST_INSTANCE_ID           # → ssh://root@<host>:<port>
# พอร์ต 8080 ภายนอก (ไม่จำเป็น เราใช้ SSH tunnel): ดู "8080/tcp" → HostPort ใน vast_instance_start.json
scp -P <port> <t0_kit>/recorder.py <t0_kit>/hidden_eval/hidden_eval_p08_receiptrush.zip ~/hw-local/vast_instance_start.json root@<host>:/root/
```

ห้ามใช้ image `vastai/pytorch` (CUDA Error 804 บน GeForce) · `dph_total` ยังไม่รวมค่า disk

**เครื่องที่เช่า** (งานแรกคือ recorder):

```bash
read -rs GH_EVIDENCE_TOKEN && export GH_EVIDENCE_TOKEN          # วาง token แล้ว Enter (ไม่แสดงบนจอ)
export NONCE=y7d6wx691lnm
git clone --branch evidence-live --single-branch \
  https://x-access-token:${GH_EVIDENCE_TOKEN}@github.com/mikiacwn/cwn-id56-track-b.git ~/evidence
mkdir -p ~/hw/results ~/hw/logs && echo setup > ~/hw/PHASE
nohup python3 ~/recorder.py --nonce "$NONCE" --examinee 56b \
  --repo ~/evidence --watch ~/hw/results --phase-file ~/hw/PHASE > ~/recorder.log 2>&1 &
sleep 1; pgrep -f 'python3 /root/recorder.py' > ~/hw/logs/recorder.pid   # pid ของ python เอง (ไม่ใช่ subshell) · kill ต้องถึงตัว recorder
mkdir -p ~/evidence/evidence/live/timelapse/frames                       # scp ของ capture.py ต้องมีโฟลเดอร์ปลายทาง
cp ~/vast_instance_start.json ~/evidence/evidence/live/
sleep 15 && tail -3 ~/recorder.log                                 # ต้องเห็น heartbeat seq 1 · ไม่มี error
```

ติดตั้งและตรวจ (ยังเป็น `setup`):

```bash
git clone https://x-access-token:${GH_EVIDENCE_TOKEN}@github.com/mikiacwn/cwn-id56-track-b.git ~/repo
cd ~/repo/hw/app && git log -1 --format='%h %s'                  # ต้องเป็น commit ที่ push ในขั้น 1.4
pip install -q vllm peft huggingface_hub pyarrow pillow && pip install -q -U brotli   # brotli 1.1 ทำให้ hf download ล้ม (TypeError: process() takes no keyword arguments)
python3 -c "import torch;print(torch.cuda.is_available(), torch.cuda.device_count())"   # ต้องได้: True 2
python3 -c "import vllm, peft, transformers;print(vllm.__version__, peft.__version__, transformers.__version__)"
apt-get update -y && DEBIAN_FRONTEND=noninteractive apt-get install -y nginx psmisc ffmpeg unzip gcc g++   # gcc: triton คอมไพล์ kernel ตอนเทรน (image runtime ไม่มี)
hf download Qwen/Qwen3-VL-2B-Instruct                           # ห้ามตั้ง HF_HUB_OFFLINE=1
source ai/serve/rental_env.sh                                      # HW_DIR · LOG_DIR · NONCE · STUDENT_TAG · ulimit
read -rs AI_API_KEY && export AI_API_KEY                           # สุ่มบนเครื่องเรา: openssl rand -hex 24 (ใช้ค่าเดียวกันใน .env ของเว็บ)
mkdir -p ~/hw/hidden_eval && cd ~/hw && unzip -oq ~/hidden_eval_p08_receiptrush.zip && cd ~/repo/hw/app
python3 ai/eval/eval_hidden.py --check-only || true                # ตรวจ nonce/ORDER/sha256 ของชุดวัดผลลับ
python3 ai/train/prepare_data.py                                   # M1: split.json · DATA-CARD.md (validation/train ของ CORD-v2 เท่านั้น)
nohup python3 dashboard/remote_agent.py > ~/hw/logs/dash_agent.log 2>&1 &
nvidia-smi --query-gpu=index,memory.used --format=csv              # GPU ทั้ง 2 ใบว่าง
```

**เครื่องเรา** (timelapse K15 · เปิดค้างไว้จนจบ eval):

```bash
ssh -N -L 8090:127.0.0.1:8090 -L 18080:127.0.0.1:8080 -p <port> root@<host> &     # dashboard + NGINX (ขั้น C1)
python3 hw/app/dashboard/server.py &                                                # http://127.0.0.1:8095/
python3 hw/app/dashboard/capture.py --ssh root@<host> --ssh-port <port> &           # ทุก 20 วินาที ช่วง train/eval
```

## 3. เทรน (phase `train` · ≤ 60 นาที)

```bash
set_phase train
torchrun --standalone --nproc_per_node 2 ai/train/train_lora.py 2>&1 | tee ~/hw/logs/train.log
```

- ค่าเริ่มต้น: 3 epochs · batch 4/GPU · lr 2e-4 · rank 16 · image_size 1024 · หยุดเองที่ 55 นาที (สำรอง 8 นาทีให้ validation/บันทึก)
- ประมาณจาก LAB 2 (0.345 วินาที/ใบ ที่ 1280 px บน 1 GPU): train ≈ 2 นาที/epoch + validation ≈ 2.5 นาที/epoch → 3 epochs ≈ 15 นาที
- หลัง step ที่ 6 สคริปต์พิมพ์ `ETA: … epoch 1 + validation ends at ~X min` · ถ้าขึ้น **WARNING** (epoch 1 จบหลังนาทีที่ 27.5 → epoch 2 ไม่ทัน · M4c ต้องมี ≥ 2 epoch):
  Ctrl-C แล้วรันใหม่ด้วย `--image-size 768 --max-minutes <55 − นาทีที่ใช้ไปในช่วง train>` (ช่วง `train` รวมต้อง ≤ 60 นาที)
- จบแล้วตรวจ: `ls ~/hw/results/train` มี train-config.json · train-log.csv · val-log.csv · model-card.json · val_predictions.jsonl (ของ trained) · weights/adapter.tar.gz · `ls ~/hw/adapter`
- `nvidia-smi` ต้องว่างทั้ง 2 ใบก่อนขั้นต่อไป (ไม่มี process ค้าง)

## 4. เปิด serving แบบที่ 3 แล้ววัดคุณภาพ (phase `serve` → `eval`)

```bash
set_phase serve
bash ai/serve/start_c3.sh                       # 8001 = GPU 0 · 8002 = GPU 1 · max-num-seqs 256 · ล็อก/pid ที่ ~/hw/logs (นอก results)
bash ai/serve/install_nginx.sh c3               # nginx.conf · nginx_c1.conf · nginx_c2.conf → results/serving/ ด้วย
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/v1/models                                     # 401 (ไม่มี key · ไปที่ ~/hw/logs/nginx_rejected.log)
curl -s -H "Authorization: Bearer $AI_API_KEY" http://127.0.0.1:8080/v1/models | head -c 300; echo             # มี receiptrush
nvidia-smi --query-gpu=index,memory.used --format=csv                                                        # ทั้ง 2 ใบ ≥ 500 MB
set_phase eval
python3 ai/eval/eval_val.py --model baseline && python3 ai/eval/eval_val.py --model trained   # M3 → val_predictions.jsonl
python3 ai/eval/eval_hidden.py --model baseline --hidden-dir ~/hw/hidden_eval
python3 ai/eval/eval_hidden.py --model trained  --hidden-dir ~/hw/hidden_eval
python3 ai/eval/eval_hidden.py --check-only
python3 tools/check_results.py --results ~/hw/results 2>&1 | grep -E 'K7|K8|K9' | head -20       # eval: K7/K8/K9 ต้อง PASS
```

eval ต้องทำบนแบบที่ 3 (2 replica) เพื่อให้แต่ละกลุ่ม GPU ได้ ≥ 20% (K8) และ GPU ทั้ง 2 ใบมีหน่วยความจำ ≥ 500 MB ในช่วง `eval` (K4)

## 5. ขั้น C1: เว็บบนเครื่องเรา → GPU (phase `serve`)

**เครื่องที่เช่า:** `set_phase serve`

**เครื่องเรา** (หยุด stack แทร็ก A ก่อน · tunnel 18080 เปิดแล้วจากขั้น 2):

```bash
cd hw/app
# .env (gitignored): เอาบล็อก "โหมด GPU" ใน .env.example มาใส่ · AI_API_KEY = ค่าเดียวกับเครื่องที่เช่า · VAST_INSTANCE_ID=<id>
docker compose up -d --build --no-deps db web
docker compose exec web node -e "import('sharp').then(m=>console.log('sharp', m.default.versions.sharp))"   # sharp 0.33.5
curl -s -X POST -H "X-Test-Key: hw-test-key" http://127.0.0.1:3430/api/test/reset; echo   # ล้างรายการก่อนฉาก
export NONCE=y7d6wx691lnm HIDDEN_EVAL_DIR=~/hw-local/hidden_eval
python3 tools/gpu_scene.py --scene e2e                        # → hw/evidence/gif/gpu-e2e.gif (ส่ง 10 แรกของ ORDER ผ่าน /submit)
python3 tools/make_e2e_md.py --out ../drafts/E2E.md           # ตาราง 10 รายการ request_id / x_upstream / สถานะ
```

ตรวจ: build-stamp แสดง `AI_MODE gpu` · commit · instance id · เวลา UTC · ตาราง /telemetry มี 8001 และ 8002 สถานะ up · E2E.md มีทั้ง 2 กลุ่ม GPU

## 6. วัดความจุ c1 → c2 → c3 + ฉาก gpu-load (phase `load`)

**เครื่องที่เช่า:**

```bash
bash ai/serve/run_load.sh 2>&1 | tee ~/hw/logs/run_load.log
```

`run_load.sh` ทำให้เองตามลำดับ: (serve) หยุด 8001 ด้วย `stop_replica.sh` (รอจน GPU ว่าง) → เปิด 8001 `max-num-seqs 1` → nginx_c1 → (load) loadgen c1 →
(serve) 8001 `max-num-seqs 256` → nginx_c2 → (load) loadgen c2 → nginx.conf (c3) → loadgen c3 · replica 8002 เปิดค้างตลอด (K4) ·
ถ้าหยุดกลางทาง: `bash ai/serve/run_load.sh --from c2` (หรือ c3) · ตรวจผลระหว่างทาง `python3 ai/loadgen/loadgen.py --summarize`

ฉาก `gpu-load.gif` (ยังเป็น phase `load` · หลัง ladder ของ c3 จบ · เป็น run 2 ของ 1 ขั้น ไม่กระทบ run 1 ที่ใช้ตรวจ):

```bash
# เครื่องที่เช่า (ค่า N = ความจุ c3 จาก summary.json · ถ้าเป็น 0 ใช้ 1)
python3 ai/loadgen/loadgen.py --config c3 --levels <N>
# เครื่องเรา (พร้อมกัน ภายใน 10 วินาทีแรก)
python3 tools/web_feeder.py --duration 75 &  sleep 20 && python3 tools/gpu_scene.py --scene load --seconds 18
```

## 7. Failover (phase `failover`)

```bash
# เครื่องที่เช่า
set_phase failover
python3 ai/loadgen/failover.py 2>&1 | tee ~/hw/logs/failover.log     # N_f = max(1, ⌊c3 × 0.5⌋) · หยุด 8002 ที่วินาที 30 · เปิดกลับหลังวินาที 90
# เครื่องเรา (เริ่มพร้อมกันกับ failover.py · feeder ก่อน)
python3 tools/web_feeder.py --duration 100 &  python3 tools/gpu_scene.py --scene failover --delay 24 --seconds 21
```

ตรวจ: `failover_timeline.json` · `summary.json.failover` errors_40_90 = 0 · `grep 8002 ~/hw/results/serving/nginx_error.log` มีบรรทัด connect() failed ภายใน 10 วินาทีหลัง stop_utc · GIF เห็น 8002 เป็น down และ 8001 ตัวนับยังเพิ่ม

## 8. ตรวจก่อนปิด (ยังเป็น `failover` · เครื่องที่เช่า)

```bash
python3 tools/check_results.py --results ~/hw/results          # ต้องไม่มี FAIL
python3 ai/eval/eval_hidden.py --check-only
sha256sum ~/hw/results/train/weights/adapter.tar.gz            # sha นี้ต้องอยู่ใน heartbeat แล้ว (K5): grep <sha 12 ตัวแรก> ~/evidence/evidence/live/heartbeat.jsonl
cd ~/evidence/evidence/live/timelapse && for p in train eval; do
  ffmpeg -y -framerate 1 -i frames/${p}_%04d.jpg -vf scale=1280:-2 -c:v libx264 -crf 28 -preset slow -pix_fmt yuv420p $p.mp4; done
du -h *.mp4                                                    # แต่ละไฟล์ ≤ 10 MB
```

## 9. ปิดงาน (phase `teardown`)

```bash
# เครื่องที่เช่า
set_phase teardown
# เครื่องเรา: vast_instance_end.json (ลบค่าลับ) แล้ววางใน evidence ของเครื่องที่เช่า ให้ recorder push
vastai show instance $VAST_INSTANCE_ID --raw | python3 hw/app/tools/vast_evidence.py strip - ~/hw-local/vast_instance_end.json
scp -P <port> ~/hw-local/vast_instance_end.json root@<host>:/root/evidence/evidence/live/
# เครื่องเรา: คัดลอกผลกลับ (ห้ามแก้ไฟล์ที่คัดลอกมา) + adapter สำหรับ Release
rsync -av -e "ssh -p <port>" --exclude 'train/weights/epoch-*' root@<host>:/root/hw/results/ hw/results/
# เครื่องที่เช่า: ปิด recorder แบบปกติ (ไม่ใช้ kill -9) แล้วรอ final_push=ok
kill $(cat ~/hw/logs/recorder.pid); tail -f ~/recorder.log      # รอบรรทัด "exit on signal ... final_push=ok" แล้ว Ctrl-C
```

ตรวจบน GitHub ว่า commit ล่าสุดของ `evidence-live` มี heartbeat phase `teardown` แล้วจึงลบเครื่อง:

```bash
# เครื่องเรา (หยุด capture.py · server.py · tunnel ก่อน)
vastai destroy instance $VAST_INSTANCE_ID
vastai show instances | python3 hw/app/tools/vast_evidence.py empty - ~/hw-local/instances_empty.txt     # exit 0 = ไม่มีเครื่องป้ายนี้
# ภายใน 60 นาที
python3 hw/app/tools/vast_backcheck.py --instance-id $VAST_INSTANCE_ID --out ~/hw-local/vast_backcheck.mp4
```

## 10. หลังลบเครื่อง (เครื่องเรา)

```bash
python3 hw/app/ai/train/plot_curves.py --results-dir hw/results/train            # → curves.png (M2)
python3 hw/app/tools/check_results.py --results hw/results
python3 hw/app/tools/make_reports.py all --results hw/results --live <evidence clone>/evidence/live   # → hw/drafts/*.md
grep -n '✍' hw/drafts/*.md       # เขียนส่วนที่ต้องคิดเอง (M4b ดูภาพ · คอขวด · ข้อสรุป) แล้วย้าย:
#   COMPARE.md → hw/results/train/ · SERVING.md → hw/results/serving/ · E2E.md → hw/results/deploy/ · cost.md → hw/results/ · DELIVERY.md → hw/
```

1–24 ชม. หลังลบเครื่อง: export CSV จากหน้า Billing → `vast_billing.csv` · รัน `make_reports.py cost` ใหม่ · วาง `instances_empty.txt` · `vast_backcheck.mp4` · `vast_billing.csv` ใน clone ของ `evidence-live` บนเครื่องเรา แล้ว commit ปิดงาน 1 ครั้ง + push (แก้ไฟล์อื่นไม่ได้) ·
ลบ token `hw-evidence-56b` · ตรวจรายการ [ตรวจตัวเองก่อนส่ง] ของ README · `git tag hw-final && git push origin main hw-final` · `gh release create hw-final hw/results/train/weights/adapter.tar.gz --title hw-final --notes "weights"`

## ภาคผนวก · ถ้าเกิดปัญหา

| อาการ | ทำอย่างนี้ |
|---|---|
| `torch.cuda.is_available()` เป็น False หลัง `pip install vllm` | ตรวจว่า pip ไม่ได้เปลี่ยน torch เป็นรุ่น CPU: `pip show torch` · ติดตั้ง vllm รุ่นที่ตรงกับ CUDA 12.4 |
| vLLM ไม่ขึ้นใน 15 นาที | `tail -50 ~/hw/logs/vllm_8001.log` · GPU ไม่ว่าง → `bash ai/serve/stop_replica.sh 8001 --force` |
| หยุด replica แล้ว GPU ยังไม่ว่าง (`VLLM::EngineCore` ค้าง) | `bash ai/serve/stop_replica.sh <port> --force` (ฆ่าทั้ง process tree และรอจน nvidia-smi ว่าง) |
| NGINX ตอบ 500 กับภาพใหญ่ | ดู `results/serving/nginx_error.log` · conf ตั้ง `user root` + `client_body_buffer_size 32m` แล้ว |
| loadgen ล้มกลาง ladder | `python3 ai/loadgen/loadgen.py --summarize` ดูขั้นที่มี แล้ว `run_load.sh --from <cX>` (ขั้นซ้ำจะเป็น run 2 · ตัวตรวจใช้ run 1) |
| recorder push ไม่ได้ | `tail ~/recorder.log` · เน็ต/โทเค็น · recorder ลองใหม่รอบถัดไปเอง (K3: ห่างกันต้อง ≤ 15 นาที) |
| เว็บส่งภาพต้นฉบับ (log ขึ้น `sharp unavailable`) | build image ใหม่ `docker compose build web` · ตรวจด้วยคำสั่ง `node -e "import('sharp')"` ในขั้น 5 |
| `hf download` ล้มด้วย `TypeError: process() takes no keyword arguments` | `pip install -U brotli` (httpx2 ต้องการ Brotli ≥ 1.2) แล้วรันซ้ำ · `huggingface-cli` ไม่มีแล้วใน huggingface_hub 2.x ใช้ `hf download` |
| เทรนล้มทันทีด้วย `RuntimeError: Failed to find C compiler` (triton) | `apt-get install -y gcc g++` แล้วรัน torchrun ซ้ำ (ยังอยู่ในช่วง `train` เดิม · ไฟล์ผลถูกเขียนทับ) |
| `nginx -t`: `could not build map_hash, you should increase map_hash_bucket_size: 64` | conf ทั้ง 3 ไฟล์มี `map_hash_bucket_size 128;` แล้ว (key ยาว 48 ตัวอักษร) |
| `capture.py`: `scp: dest open ... No such file or directory` | capture.py สร้างโฟลเดอร์ `timelapse/frames/` ให้เองก่อนส่งภาพแรกแล้ว · ภาพที่ส่งไม่สำเร็จให้ลบทิ้งแล้วเริ่ม capture ใหม่ (เลขภาพเริ่ม 0001 ใหม่) |

## ภาคผนวก · สาธิตสด 10 นาที (ถ้าผู้สอนเรียก)

เงื่อนไขตามโจทย์: เช่าเครื่อง GPU 1 ใบ · โหลด weights จาก Release `hw-final` · รันกับรายการใหม่ 10 รายการที่ผู้สอนส่งให้ตอนนั้น · ขั้นตอนนี้ใช้สคริปต์ชุดเดียวกับวันเช่าจริง แต่**ยังไม่ได้ซ้อมบนเครื่องเช่าเครื่องใหม่**

เตรียมก่อนถึงเวลานัด (ประมาณ 15 นาที · ไม่นับใน 10 นาที): เช่า GPU 1 ใบ VRAM ≥ 24 GB (image เดียวกับวันเช่าจริง) แล้วติดตั้งตามขั้นที่ 2

```bash
git clone https://github.com/mikiacwn/cwn-id56-track-b.git ~/repo && cd ~/repo/hw/app
pip install -q vllm peft huggingface_hub pyarrow pillow && pip install -q -U brotli
apt-get update -y && DEBIAN_FRONTEND=noninteractive apt-get install -y nginx psmisc unzip curl
hf download Qwen/Qwen3-VL-2B-Instruct
source ai/serve/rental_env.sh && read -rs AI_API_KEY && export AI_API_KEY      # key ใหม่สำหรับการสาธิต
```

ช่วงสาธิต (แชร์จอ):

```bash
# 1) โหลด weights จาก Release แล้วตรวจ sha256 ให้ตรงกับ model-card.json
mkdir -p ~/hw/results/train && cd ~/hw
curl -sL -o adapter.tar.gz https://github.com/mikiacwn/cwn-id56-track-b/releases/download/hw-final/adapter.tar.gz
sha256sum adapter.tar.gz      # b6d15d73bc473970216c45f920898bd01a6a562818fd413c3c51b89893ce2a56
tar -xzf adapter.tar.gz -C ~/hw && ls ~/hw/adapter               # ไฟล์ในแพ็กอยู่ใต้ adapter/ → ต้องเห็น adapter_config.json · adapter_model.safetensors
cp ~/repo/hw/results/train/train-config.json ~/hw/results/train/

# 2) เปิด vLLM 1 replica + NGINX แบบ c1
cd ~/repo/hw/app && bash ai/serve/start_c1.sh && bash ai/serve/install_nginx.sh c1
curl -s -H "Authorization: Bearer $AI_API_KEY" http://127.0.0.1:8080/v1/models | head -c 300; echo      # มี receiptrush

# 3) รัน 10 รายการของผู้สอน (โฟลเดอร์ต้องมี manifest.csv คอลัมน์ id,sha256 และไฟล์ภาพชื่อตาม id)
python3 ai/eval/eval_hidden.py --model trained --hidden-dir ~/demo_items --image-size 1024
head -3 ~/hw/results/quality/predictions.jsonl
```

- ถ้าผู้สอนส่งมาเฉพาะภาพ ไม่มี `manifest.csv`: สร้างด้วย `cd ~/demo_items && (echo id,sha256; for f in *.jpg; do echo "${f%.*},$(sha256sum "$f" | cut -d' ' -f1)"; done) > manifest.csv`
- สคริปต์เตือนว่า manifest มี 10 id (โจทย์กำหนด 100) เป็นเรื่องปกติของการสาธิต
- เวลาที่คาด: โหลดโมเดลเข้า GPU ≈ 2 นาที (โมเดลฐานดาวน์โหลดไว้แล้วในขั้นเตรียม) · 10 รายการ ≈ 10–20 วินาที
- จบแล้วลบเครื่องทันที และไม่ commit ภาพของผู้สอน

## บันทึกวันเช่าจริง (20 ธ.ค. 2026 · instance 66892954 · 2× RTX 4090)

- เครื่องสร้างโดยไม่มี `-p 8080 -p 8090` (ใช้ SSH tunnel อย่างเดียว) · แทร็ก A เช่าพร้อมกัน จึงใช้พอร์ตบนเครื่องเรา 28080 (→ 8080) · 28090 (→ 8090) · dashboard 8095 และเว็บ `.env` ตั้ง `AI_BASE_URL=http://host.docker.internal:28080` · `server.py` ใช้ `REMOTE_STATE_URL=http://127.0.0.1:28090/state`
- ไม่มี CLI `vastai` บนเครื่องเรา: อ่านข้อมูลเครื่องจาก `GET https://console.vast.ai/api/v0/instances/<id>/` (คีย์ `instances`) แล้วส่งเข้า `vast_evidence.py strip`
- `pip install vllm` (0.35.0) เปลี่ยน torch เป็น 2.14.0+cu130 · `torch.cuda.is_available()` ยังเป็น `True 2`
- push แรกของ recorder ได้ 403 เพราะ token ยังไม่มีสิทธิ์ Contents: write · แก้สิทธิ์ token เดิมบน GitHub แล้ว recorder push สำเร็จเองรอบถัดไป (04:56:55Z · 8 นาทีหลัง heartbeat แรก · ไม่เกิน 15 นาทีของ K3)

- เวลาจริง (UTC): setup 04:48:52 · train 05:04:08–05:17:19 (เทรน 9.9 นาที) · serve 05:17 · eval 05:21–05:23 · C1 05:23–05:25 · load 05:26:48–05:59 (c1 · c2 · c3 + ฉาก gpu-load) · failover 05:59:17 · teardown 06:02:26 · recorder ปิด 06:11:38 (`final_push=ok` · 584 บรรทัด) · ลบเครื่อง 06:12:16 · backcheck 06:13
- เว็บของเรา (พอร์ต 3430) ใช้สลับกับแทร็ก A ผ่าน `_private/web.lock`: C1 ก่อน แล้วคืนล็อกให้แทร็ก A ระหว่าง ladder · กลับมาอัด gpu-load / gpu-failover หลัง c3 จบ
- สิ่งที่เรียนรู้: `max_fails=1 fail_timeout=30s` ไวเกินไปที่ภาระสูง (c3 N = 256: worker ของ NGINX ตัวเดียวเจอ `recv() failed (104)` จาก 8001 เวลา 05:54:35Z แล้วจาก 8002 เวลา 05:54:47Z จึงถอดทั้ง 2 ปลายทางใน worker นั้น → ตอบ `no live upstreams` 463 คำขอใน 22 วินาที ทั้งที่ replica ทั้งคู่ยังทำงาน รายละเอียดใน `SERVING.md` ข้อ 4 · `$upstream_addr` = `receiptrush`) · และบรรทัด `connect() failed` ของ Failover เกิดหลัง `fail_timeout` (ครั้งแรก +31 s) ส่วนวินาทีที่หยุดมีแต่ `recv() failed (104)` / `prematurely closed` · ครั้งหน้าใช้ `max_fails=3 fail_timeout=5s` (ทั้ง 2 เรื่องอยู่ใน `results/serving/SERVING.md` หัวข้อ 4.1)
