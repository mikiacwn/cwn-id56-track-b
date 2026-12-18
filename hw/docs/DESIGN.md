# Design · ReceiptRush (โจทย์ 8 · แทร็ก B)

**ป้ายเครื่อง:** `hw-56b-y7d6wx` · **อ้างอิง:** [REQUIREMENTS.md](REQUIREMENTS.md) · [USER-STORIES.md](USER-STORIES.md) · [TEST-DATA.md](TEST-DATA.md)

ระบบมี 2 ฝั่งที่คุยกันด้วย HTTP โดยตรง ไม่มีโบรกเกอร์ข้อความ: **เครื่องเรา** (เว็บ Next.js + PostgreSQL + Dispatcher) และ **เครื่องที่เช่า 1 โหนด × 2 GPU** (NGINX + vLLM 1 replica ต่อ GPU รัน `Qwen/Qwen3-VL-2B-Instruct` + LoRA ที่เทรนเอง) · เครื่องที่เช่าเรียกกลับมาหาเครื่องเราไม่ได้ Dispatcher จึงเป็นฝ่ายเรียก NGINX เสมอ · กติกาสถานะคิดที่เว็บ ฝั่ง GPU ส่งกลับเฉพาะคำตอบดิบของโมเดลพร้อม logprobs

## 1. Architecture (Mermaid 1/4)

```mermaid
flowchart LR
    subgraph LOCAL["เครื่องเรา · docker compose"]
        B["เบราว์เซอร์<br/>staff1 · staff2 · reviewer1 · admin1"]
        W["web · Next.js :3430<br/>หน้าจอ · ตรวจ G1 G2 G3 G6<br/>answer.ts · rules.ts R1-R4 G7<br/>รายงาน · /telemetry"]
        DB[("db · PostgreSQL<br/>items = Outbox")]
        D["Dispatcher<br/>worker ใน service web<br/>G4 · G5 · คิด conf_pct"]
        NM["nginx โหมดจำลอง :8080<br/>least_conn + Failover"]
        M0["mock-ai-0 :8001"]
        M1["mock-ai-1 :8002"]
    end
    subgraph GPU["เครื่องที่เช่า Vast.ai · hw-56b-y7d6wx"]
        NG["NGINX :8080<br/>ตรวจ API key · least_conn<br/>proxy_buffering off<br/>X-Request-Id · X-Upstream"]
        subgraph G0["GPU 0 · CUDA_VISIBLE_DEVICES=0"]
            V0["vLLM replica<br/>127.0.0.1:8001<br/>Continuous Batching"]
        end
        subgraph G1["GPU 1 · CUDA_VISIBLE_DEVICES=1"]
            V1["vLLM replica<br/>127.0.0.1:8002<br/>Continuous Batching"]
        end
    end
    B -->|"HTTP"| W
    W <--> DB
    D <-->|"FOR UPDATE SKIP LOCKED"| DB
    D -->|"AI_MODE=mock · Bearer key"| NM
    NM --> M0
    NM --> M1
    D -->|"AI_MODE=gpu · AI_BASE_URL · Bearer key"| NG
    NG --> V0
    NG --> V1
```

| ส่วน | อยู่ที่ | หน้าที่ |
|---|---|---|
| `web` | เครื่องเรา `:3430` | หน้าจอทั้งหมด · ตรวจสิทธิ์และขนาดชุด · แปลงคำตอบเป็น `answer` ด้วย `lib/answer.ts` · คิดสถานะด้วย `lib/rules.ts` · รายงาน · `/telemetry` · API ทดสอบ |
| `db` | เครื่องเรา | บัญชี รายการ คำตอบของโมเดล ประวัติการแก้ผล และเป็น Outbox |
| Dispatcher | worker ใน process ของ `web` (เริ่มตอน server start · `DISPATCHER_CONCURRENCY` = 8) | หยิบรายการตาม G4 → ส่ง `POST /v1/chat/completions` ไป NGINX → คิด `answer` และสถานะ → บันทึก · ลองซ้ำตาม G5 |
| `nginx` · `mock-ai-0` · `mock-ai-1` | เครื่องเรา (โหมดจำลอง) | config และรูปแบบล็อกเดียวกับโหมด GPU · mock ตอบรูปแบบ OpenAI chat completions จากชื่อไฟล์ |
| NGINX + vLLM 2 replica | เครื่องที่เช่า (โหมด GPU) | 1 replica ต่อ GPU (Data Parallelism) · Continuous Batching · adapter LoRA ชื่อ `receiptrush` |

## 2. ER Diagram (Mermaid 2/4)

```mermaid
erDiagram
    users ||--o{ batches : "ส่ง"
    batches ||--|{ items : "มี"
    items ||--o{ overrides : "ถูกแก้"
    users ||--o{ overrides : "แก้"

    users {
        int id PK
        text username UK
        text password_hash
        text role "staff หรือ reviewer หรือ admin"
        text unit "U1 แผนกขาย หรือ U2 แผนกที่ปรึกษา หรือ null"
    }
    batches {
        uuid id PK
        int user_id FK
        text unit
        bool urgent
        int size
        timestamptz created_at
    }
    items {
        uuid id PK
        uuid batch_id FK
        text unit
        bool urgent
        int enqueue_order "ลำดับไฟล์ในชุด"
        text filename
        text file_path
        int size_bytes
        text status "QUEUED PROCESSING OK WARN ALERT INVALID ERROR"
        text original_status "สถานะจากระบบก่อนแก้"
        numeric total "T จำนวนเต็ม หรือ null"
        int n_items "I"
        numeric sum_items "S"
        int conf_pct "0 ถึง 100"
        jsonb raw "text logprobs completion_tokens"
        jsonb parsed_items "รายการ name qty price"
        text finish_reason
        int attempts "0 ถึง 3"
        int seq "data-seq"
        text upstream "X-Upstream"
        text request_id "X-Request-Id"
        text last_error
        timestamptz created_at
        timestamptz picked_at
        timestamptz lease_until
        timestamptz finished_at
    }
    overrides {
        int id PK
        uuid item_id FK
        int reviewer_id FK
        text old_status
        text new_status
        text reason
        timestamptz created_at
    }
    dispatcher_state {
        int id PK "มีแถวเดียว id = 1"
        bool paused
        int consecutive_urgent
        int next_seq
    }
    upstream_stats {
        text upstream PK "ค่าเดียวกับ X-Upstream"
        int response_count
        timestamptz last_response_at
        timestamptz last_ok_at
        timestamptz last_fail_at
        bool last_ok
    }
```

- ดัชนี: `items(status, urgent, created_at, enqueue_order)` สำหรับการหยิบ · `items(unit, created_at)` สำหรับ `/results` และรายงาน
- `total` และ `sum_items` เป็น `numeric(30,0)` อ่านเป็น `BigInt` ในโค้ด เพื่อให้ R1 · R2 เทียบด้วยจำนวนเต็มเสมอ
- วันของรายงาน = `(created_at AT TIME ZONE 'Asia/Bangkok')::date`

## 3. Sequence Diagram (Mermaid 3/4)

```mermaid
sequenceDiagram
    actor S as ผู้ส่งงาน staff1
    participant W as web + PostgreSQL
    participant D as Dispatcher
    participant N as NGINX :8080
    participant V as vLLM GPU 0 หรือ GPU 1
    S->>W: POST /api/batches ไฟล์ 1-30 ใบ และ urgent
    W->>W: ตรวจสิทธิ์ G12 แล้วตรวจ G1 G2 G3
    W->>W: BEGIN และ advisory lock แล้วนับ P ตาม G6
    alt ผิด G1 ถึง G3
        W-->>S: 400 พร้อมข้อความ ไม่บันทึกรายการใด
    else ชุดปกติ และ P + n เกิน 200
        W-->>S: 429 พร้อม Retry-After
    else ผ่าน
        W->>W: INSERT batches และ items สถานะ QUEUED แล้ว COMMIT
        W-->>S: 201 รับแล้ว
    end
    loop จนคิวว่าง
        D->>W: claim ตาม G4 ด้วย SKIP LOCKED ตั้ง PROCESSING และ seq
        D->>N: POST /v1/chat/completions พร้อม Bearer key และ X-Attempt
        N->>V: least_conn และ proxy_next_upstream เมื่อเชื่อมต่อไม่ได้
        V-->>N: 200 message.content และ logprobs และ usage
        N-->>D: แนบ X-Request-Id และ X-Upstream
        alt 200 และแปลง JSON ได้
            D->>D: answer.ts คิด total n_items sum_items conf_pct
            D->>W: rules.ts คิดสถานะ R1-R4 G7 แล้วบันทึก status และ original_status
        else ล้มเหลว และ attempts น้อยกว่า 3
            D->>N: ส่งซ้ำ attempts + 1
        else ล้มเหลวครบ 3 ครั้ง
            D->>W: ตั้ง ERROR
        end
    end
    S->>W: GET /results
    W-->>S: result-row พร้อม data-status
```

## 4. State Diagram ของรายการ (Mermaid 4/4)

```mermaid
stateDiagram-v2
    state "แก้ผลแล้ว สถานะใหม่ใดก็ได้ original_status คงเดิม" as OVERRIDDEN
    [*] --> QUEUED: รับชุด ผ่าน G1 G2 G3 G6
    QUEUED --> PROCESSING: Dispatcher หยิบตาม G4 ได้ seq และ attempts = 1
    PROCESSING --> PROCESSING: ล้มเหลว attempts น้อยกว่า 3 ส่งซ้ำตาม G5
    PROCESSING --> ERROR: ล้มเหลวครบ 3 ครั้ง
    PROCESSING --> INVALID: R4 T เป็น null หรือ T ≤ 0
    PROCESSING --> ALERT: R3 I = 0
    PROCESSING --> WARN: R1 T ≥ 500000 หรือ R2 ต่างเกิน 1 เปอร์เซ็นต์
    PROCESSING --> OK: ไม่เข้ากติกาใด
    OK --> OVERRIDDEN: ผู้ตรวจทานแก้ผล G8
    WARN --> OVERRIDDEN: ผู้ตรวจทานแก้ผล G8
    ALERT --> OVERRIDDEN: ผู้ตรวจทานแก้ผล G8
    INVALID --> OVERRIDDEN: ผู้ตรวจทานแก้ผล G8
    OVERRIDDEN --> OVERRIDDEN: แก้ซ้ำได้ ทุกครั้งเก็บประวัติ
    ERROR --> [*]: ผู้ส่งงานส่งใบนั้นใหม่เป็นรายการใหม่
```

การเลือกสถานะเมื่อเข้าหลายกติกา (G7): `INVALID` > `ALERT` > `WARN` > `OK` · ผู้ตรวจทานแก้ผลเป็น `OK` `WARN` `ALERT` หรือ `INVALID` ได้ (ไม่แก้เป็น `QUEUED` `PROCESSING`) · รายการ `ERROR` ไม่มีคำตอบให้แก้ ผู้ส่งงานส่งใหม่

### 4.1 แปลงคำตอบเป็น `answer` (`web/lib/answer.ts` · Python รุ่นเดียวกันที่ `ai/eval/answer.py`)

```ts
// ตัดทุกตัวที่ไม่ใช่ 0-9 แล้วอ่านเป็นจำนวนเต็ม · ไม่เหลือเลข = null  ("60.000" → 60000 · "Rp 1,346,000" → 1346000)
export function toInt(v: unknown): bigint | null {
  if (v === null || v === undefined) return null;
  const d = String(v).replace(/[^0-9]/g, '');
  return d === '' ? null : BigInt(d);
}

export function parseAnswer(text: string, finishReason: string) {
  if (finishReason === 'length') return null;                 // ถูกตัดที่ max_tokens = แปลงไม่ได้
  let obj: any;
  try { obj = JSON.parse(stripFence(text.trim())); } catch { return null; }
  if (!obj || typeof obj !== 'object' || !('total' in obj)) return null;
  const items = Array.isArray(obj.items) ? obj.items
              : obj.items && typeof obj.items === 'object' ? [obj.items]   // object เดียว = 1 รายการ
              : null;
  if (items === null) return null;
  const sum = items.reduce((s: bigint, it: any) => s + (toInt(it?.price) ?? 0n), 0n);  // ราคาแปลงไม่ได้นับ 0
  return { total: toInt(obj.total), n_items: items.length, sum_items: sum };
}
```

`conf_pct` คิดแยกจาก logprobs ตามข้อ 5.4 แล้วรวมเป็น `answer = {total, n_items, sum_items, conf_pct}` · `answer` เป็น `null` → การส่งครั้งนั้นล้มเหลวตาม G5 (หัวข้อ 4 ของไฟล์โจทย์: JSON แปลงไม่ได้ = `answer` `null` และรายการเป็น `ERROR` ตาม G5)

### 4.2 ฟังก์ชันกติกา (`web/lib/rules.ts` · ใช้ทั้ง 2 โหมด)

```ts
type Status = 'OK' | 'WARN' | 'ALERT' | 'INVALID';
const RANK: Record<Status, number> = { OK: 0, WARN: 1, ALERT: 2, INVALID: 3 };

export const R1_LIMIT = 500_000n;      // วงเงินต่อใบ
export const URGENT_MAX = 5;           // G3
export const NORMAL_QUEUE_CAP = 200;   // G6

export function evaluateStatus(a: { total: bigint | null; n_items: number; sum_items: bigint }): Status {
  const T = a.total, I = a.n_items, S = a.sum_items;
  const hits: Status[] = ['OK'];
  if (T === null || T <= 0n) {
    hits.push('INVALID');                                  // R4
  } else {
    if (T >= R1_LIMIT) hits.push('WARN');                  // R1
    const diff = S > T ? S - T : T - S;
    if (diff * 100n > T) hits.push('WARN');                // R2 ต่างเกิน 1% ของ T (เทียบจำนวนเต็ม)
  }
  if (I === 0) hits.push('ALERT');                         // R3
  return hits.reduce((x, y) => (RANK[y] > RANK[x] ? y : x)); // G7
}
```

ค่าตัวเลขเส้นของ R1 · R2 และเพดาน G3 · G6 อยู่ในไฟล์นี้ไฟล์เดียว เพื่อให้ `BUG_MODE=1` เปลี่ยนได้ที่เดียว ([BUGS-SECRET.md](BUGS-SECRET.md)) · R2 ไม่ประเมินเมื่อ T ไม่ใช่จำนวนบวก เพราะ R4 ให้ `INVALID` ซึ่งสูงกว่าอยู่แล้ว

## 5. API Contract · Dispatcher ↔ NGINX ↔ upstream

ใช้สัญญาเดียวกันทั้งโหมด GPU (vLLM) และโหมดจำลอง (`mock-ai-0` · `mock-ai-1`) คือ OpenAI-compatible Chat Completions ที่ vLLM ให้บริการ

### 5.1 Endpoints (NGINX `:8080`)

| Method · Path | ผู้ตอบ | Auth | ใช้ทำอะไร |
|---|---|---|---|
| `GET /lb/health` | NGINX | ไม่ต้อง | NGINX พร้อม → `200 {"status":"ok"}` |
| `GET /v1/models` | upstream (ผ่าน NGINX) | Bearer | replica พร้อม · มีโมเดล `Qwen/Qwen3-VL-2B-Instruct` และ LoRA `receiptrush` |
| `POST /v1/chat/completions` | NGINX → upstream (`least_conn`) | `Authorization: Bearer <AI_API_KEY>` | อ่านใบเสร็จ 1 ใบ |

### 5.2 Request · `POST /v1/chat/completions`

| Header | ค่า |
|---|---|
| `Authorization` | `Bearer <AI_API_KEY>` · NGINX ตรวจด้วย `map $http_authorization` ไม่ตรง → `401` ไม่ส่งต่อ |
| `Content-Type` | `application/json` |
| `X-Attempt` | `1` · `2` · `3` (ครั้งที่ส่งของรายการนี้ · ให้ mock ตอบ `fail2` ได้สม่ำเสมอแม้ NGINX สลับ container · vLLM ไม่สนใจ) |
| `X-Item-Id` | uuid ของรายการ (trace) |
| `X-Item-Filename` | ชื่อไฟล์เดิม (percent-encoded) · mock ใช้ตอบตามรูปแบบ `i<I>_s<S>_t<T>` · vLLM ไม่สนใจ |
| timeout | Dispatcher 60 วินาทีต่อครั้ง (นับถึงอ่าน body ครบ) · NGINX `proxy_connect_timeout 2s` · `proxy_read_timeout 60s` |

```json
{
  "model": "receiptrush",
  "temperature": 0,
  "max_tokens": 512,
  "logprobs": true,
  "top_logprobs": 1,
  "stream": false,
  "messages": [
    {"role": "system", "content": "<system prompt จาก results/train/prompt.md>"},
    {"role": "user", "content": [
      {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,/9j/4AAQ..."}},
      {"type": "text", "text": "Read this receipt and answer with the JSON object only."}
    ]}
  ]
}
```

- `model`: โมเดลที่เทรน = `receiptrush` (LoRA ที่ vLLM โหลดด้วย `--lora-modules`) · Baseline = `Qwen/Qwen3-VL-2B-Instruct` (ไม่ใส่ adapter) ผ่าน vLLM และ NGINX ชุดเดียวกัน · prompt · ขนาดภาพ · `temperature 0` · `max_tokens 512` เหมือนกันทุกครั้ง
- system prompt สั่งให้ตอบ JSON 1 ก้อน ช่องเรียง `{"items": [{"name": "...", "qty": "...", "price": "..."}], "total": "..."}` · ยอดเงินตอบเป็นข้อความตามที่พิมพ์ในใบ · อ่านยอดรวมไม่ได้ตอบ `"total": null` · **ไม่สั่งให้โมเดลพิมพ์ตัวเลขความมั่นใจ**
- ภาพถูกย่อให้ด้านยาวเท่า `image_size` ใน `train-config.json` (ฟังก์ชันเดียวกันใน Dispatcher · `ai/eval` · `ai/loadgen`) แล้วเข้ารหัส base64 · body ของภาพ 5 MB หลัง base64 ใหญ่กว่า 1 MB จึงตั้ง `client_max_body_size 32m`
- Dispatcher ใช้ `stream: false` (ได้ข้อความและ logprobs ครบใน JSON เดียว) · การวัด Serving ใช้ `stream: true` + `stream_options: {"include_usage": true}` ตามโจทย์กลาง

### 5.3 Response `200`

Header ที่ NGINX แนบเสมอ: `X-Request-Id` (`$request_id` 32 ตัวฐาน 16) · `X-Upstream` (`$upstream_addr` · หลายที่อยู่คั่นด้วยจุลภาคเมื่อ NGINX ลองซ้ำ) · Dispatcher บันทึกตามที่ได้รับ ไม่สร้างเอง

```json
{
  "id": "chatcmpl-8f2c",
  "model": "receiptrush",
  "choices": [{
    "index": 0,
    "finish_reason": "stop",
    "message": {"role": "assistant",
      "content": "{\"items\": [{\"name\": \"Nasi Goreng\", \"qty\": \"1\", \"price\": \"35.000\"}, {\"name\": \"Es Teh\", \"qty\": \"1\", \"price\": \"25.000\"}], \"total\": \"60.000\"}"},
    "logprobs": {"content": [
      {"token": "{\"", "logprob": -0.0001},
      {"token": "...", "logprob": -0.0200},
      {"token": "\"total\": \"", "logprob": -0.0003},
      {"token": "60", "logprob": -0.0310},
      {"token": ".000", "logprob": -0.0150},
      {"token": "\"}", "logprob": -0.0002}
    ]}
  }],
  "usage": {"prompt_tokens": 1210, "completion_tokens": 58, "total_tokens": 1268}
}
```

Dispatcher เก็บ `raw` รูปแบบเดียวกับ schema ของ `predictions.jsonl` แทร็ก B:

```json
{"text": "{\"items\": [...], \"total\": \"60.000\"}",
 "logprobs": [{"token": "60", "logprob": -0.0310}, {"token": ".000", "logprob": -0.0150}],
 "completion_tokens": 58}
```

และ `answer` = `{"total": 60000, "n_items": 2, "sum_items": 60000, "conf_pct": 95}` (exp(−0.046) = 0.955 → 95)

Error: `401` key ผิด · `413` ใหญ่เกิน · `400` request ผิดรูป · `500` inference ล้ม หรือ mock `poison` / `fail2` · `502` `504` upstream ล้มหรือ timeout → ทุกกรณีเป็นความล้มเหลวของครั้งนั้นตาม G5

### 5.4 วิธีคิด `conf` และ `conf_pct` (ช่องคำตอบหลัก = `total`)

1. ต่อ `token` ของ `choices[0].logprobs.content` ตามลำดับเป็นสตริงเดียว พร้อมบันทึกช่วง `[start, end)` ของแต่ละ token (สตริงที่ต่อได้ต้องเท่ากับ `message.content`)
2. หาค่าของช่อง `total` ระดับบนสุดด้วย regex `"total"\s*:\s*("([^"]*)"|null|-?[0-9][0-9.,]*)` ตัวสุดท้ายในข้อความ · ช่วงของค่า `[valStart, valEnd)` = ตัวอักษรภายในเครื่องหมายคำพูด (ไม่รวม `"`) หรือคำ `null` หรือตัวเลข
3. เลือกทุก token ที่ช่วงซ้อนกับ `[valStart, valEnd)` เรียงตามลำดับ → `raw.logprobs` (ถ้าค่าว่าง `""` ใช้ token ที่ครอบตำแหน่ง `valStart`)
4. `conf` = exp(Σ `logprob`) · `conf_pct` = min(100, max(0, ⌊`conf` × 100⌋))
5. คำตอบที่ไม่มี `logprobs` หรือหาค่า `total` ไม่เจอ = คำตอบแปลงไม่ได้ (`answer` `null`) → ล้มเหลวตาม G5
6. `conf_pct` แสดงในแถวผล ไม่ใช้ในกติกา R1–R4 ของข้อนี้ · **โมเดลไม่ได้พิมพ์ตัวเลขความมั่นใจเอง**

### 5.5 NGINX (`hw/app/nginx/gpu/nginx.conf` · แบบที่ 3 · ส่วนใน `http {}`)

```nginx
log_format hw '$request_id|$msec|$upstream_addr|$upstream_response_time|$request_time|$status|$request_method|$uri|hw-56b-y7d6wx';
access_log /root/hw/results/serving/nginx_access.log hw;   # โหมดจำลอง: mount ออกมาที่ hw/app/logs/nginx_access.log
error_log  /root/hw/results/serving/nginx_error.log warn;
client_max_body_size 32m;                                  # ภาพ 5 MB เมื่อเข้ารหัส base64 ใหญ่กว่า 1 MB

map $http_authorization $auth_ok { default 0; include /etc/nginx/api_key.map; }   # ไฟล์ key ไม่ commit

upstream receiptrush {
    least_conn;
    server 127.0.0.1:8001 max_fails=1 fail_timeout=30s;   # GPU 0
    server 127.0.0.1:8002 max_fails=1 fail_timeout=30s;   # GPU 1
    keepalive 32;
}
server {
    listen 8080;
    add_header X-Request-Id $request_id always;
    add_header X-Upstream   $upstream_addr always;
    location = /lb/health { return 200 '{"status":"ok"}'; }
    location / {
        if ($auth_ok = 0) { return 401; }
        proxy_pass http://receiptrush;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_next_upstream error timeout non_idempotent;
        proxy_connect_timeout 2s;
        proxy_read_timeout 60s;
    }
}
```

| ไฟล์ | upstream | vLLM | ใช้กับ |
|---|---|---|---|
| `nginx_c1.conf` | `127.0.0.1:8001` ตัวเดียว | 1 replica บน GPU 0 · `--max-num-seqs 1` | แบบที่ 1 |
| `nginx_c2.conf` | `127.0.0.1:8001` ตัวเดียว | 1 replica บน GPU 0 · `--max-num-seqs 256` (Continuous Batching) | แบบที่ 2 |
| `nginx.conf` | `8001` และ `8002` ตามด้านบน · `least_conn` + Failover | 2 replica | แบบที่ 3 · ระบบจริง · วัดคุณภาพ · Failover |

- โหมดจำลองใช้ไฟล์ `hw/app/nginx/nginx.conf` ที่ต่างเพียง upstream เป็น `mock-ai-0:8001` และ `mock-ai-1:8002` (`max_fails=1 fail_timeout=30s`) · ล็อกที่ `/var/log/nginx/hw/nginx_access.log` mount เป็น `hw/app/logs/nginx_access.log` · `api_key.map` ของโหมดจำลองสร้างจาก `AI_API_KEY` ใน `.env` ตอน container เริ่ม
- ไฟล์ conf ที่ commit ใน `results/serving/` ไม่มี key จริง (`include` ไฟล์ `api_key.map` ที่อยู่ใน `.gitignore`)

### 5.6 ฝั่ง GPU (vLLM · `hw/app/ai/serve/start_c3.sh`)

```bash
# GPU 0
CUDA_VISIBLE_DEVICES=0 vllm serve Qwen/Qwen3-VL-2B-Instruct \
  --host 127.0.0.1 --port 8001 \
  --enable-lora --lora-modules receiptrush=/root/hw/adapter --max-lora-rank <lora_rank> \
  --max-num-seqs 256 --gpu-memory-utilization 0.90 \
  --max-model-len 4096 --limit-mm-per-prompt '{"image": 1}' --seed 2029947805
# GPU 1: เหมือนกันทุกค่า ยกเว้น CUDA_VISIBLE_DEVICES=1 และ --port 8002
```

- replica bind เฉพาะ `127.0.0.1` · พอร์ตออกอินเทอร์เน็ตมีแค่ `8080` ของ NGINX
- ค่าที่ใช้จริง (`--max-num-seqs` · `--gpu-memory-utilization` · `max_fails` · `fail_timeout`) รายงานใน `results/serving/SERVING.md`

## 6. Outbox และ Dispatcher (G3 · G4 · G5 · G6)

### 6.1 G3 · ชุดด่วน (ตรวจที่ API ส่งชุด `POST /api/batches`)
- อ่าน `urgent` (boolean จาก `submit-urgent`) · ผู้ส่งงานเท่านั้น (G12 · บทบาทอื่น 403)
- ตรวจตามลำดับ: n = 0 หรือ n > 30 → 400 (G1) · ไฟล์ใดไม่ใช่ JPG (`FF D8 FF`) / PNG (`89 50 4E 47 0D 0A 1A 0A`) ตาม magic bytes หรือใหญ่กว่า 5,242,880 ไบต์ → 400 (G2 · PDF ถูกปฏิเสธที่นี่) · `urgent` และ n > `URGENT_MAX` (5) → 400 (G3)
- ทุกการปฏิเสธเกิดก่อน `INSERT` จึงไม่มีรายการใดของชุดนั้นถูกบันทึก · ข้อความแสดงใน `submit-error`
- ชุดด่วนได้ `items.urgent = true` → `data-urgent="true"` และข้ามการตรวจ G6

### 6.2 G6 · เพดาน 200 และ HTTP 429
ใน transaction เดียว:
1. `SELECT pg_advisory_xact_lock(56)` กันสองแผนกส่งพร้อมกันแล้วนับ P ซ้อนกัน
2. ชุดด่วน → ข้ามข้อ 3 (ไม่นับและไม่ถูกปฏิเสธ · คุณป้อม L160)
3. `P = SELECT count(*) FROM items WHERE urgent = false AND status IN ('QUEUED','PROCESSING')` · ถ้า `P + n > NORMAL_QUEUE_CAP` (200) → `ROLLBACK` · ตอบ `429` พร้อม header `Retry-After = max(60, ceil((P + n − 200) / 8) × 60)` และข้อความ "ตอนนี้คิวเต็ม ลองใหม่ในอีก {Retry-After ÷ 60} นาที" ใน `submit-error`
4. `INSERT` `batches` และ `items` (`QUEUED` · `attempts = 0` · `seq = null` · `enqueue_order` = ลำดับไฟล์) แล้ว `COMMIT` → `201`
- รายการที่ตอบ "รับแล้ว" อยู่ในฐานข้อมูลแล้วเสมอ (ห้ามรับแล้วหาย · L158)

### 6.3 G4 · ลำดับ 4 : 1 และ `data-seq`
claim transaction (`dispatcher_state` แถวเดียว `FOR UPDATE` ทำให้การหยิบเรียงกันแน่นอนแม้มีหลาย worker):
1. `paused = true` → ไม่หยิบ รอ 100 ms
2. `normal_waiting = EXISTS (status = 'QUEUED' AND urgent = false)`
3. ถ้า `normal_waiting` และ `consecutive_urgent ≥ 4` → หยิบปกติที่เก่าสุด ตั้ง `consecutive_urgent = 0`
4. มิฉะนั้นหยิบด่วนที่เก่าสุด (`consecutive_urgent += 1`) · ไม่มีด่วน → หยิบปกติที่เก่าสุด (`consecutive_urgent = 0`)
5. เรียงในกลุ่มด้วย `created_at, enqueue_order` · `FOR UPDATE SKIP LOCKED LIMIT 1`
6. ตั้ง `status = PROCESSING` · `seq = next_seq` แล้ว `next_seq += 1` · `picked_at = now()` · `lease_until = now() + 4 นาที` · `COMMIT` แล้วจึงส่ง HTTP นอก transaction
- worker 8 ตัวทำงานขนานได้ เพราะ `seq` ถูกกำหนดใน claim transaction ที่ล็อกแถวเดียวกัน · `seq` ไม่เปลี่ยนเมื่อส่งซ้ำ

### 6.4 G5 · ลองซ้ำ 3 ครั้ง
- ล้มเหลว = HTTP ≠ 200 · เกิน 60 วินาที · เชื่อมต่อไม่ได้ · JSON แปลงไม่ได้ (รวม `finish_reason = "length"`) · ไม่มี logprobs
- ก่อนส่งแต่ละครั้ง `attempts += 1` (ครั้งแรก = 1) แล้วส่งพร้อม `X-Attempt = attempts`
- ล้มเหลวและ `attempts < 3` → บันทึก `last_error` · รอ 1 วินาที · ส่งซ้ำ (คง `seq` เดิม ไม่นับเป็นการหยิบใหม่ของ G4 · สถานะยังเป็น `PROCESSING` จึงยังนับใน P)
- ล้มเหลวและ `attempts = 3` → `status = original_status = ERROR` · `finished_at = now()` · ไม่มีครั้งที่ 4
- สำเร็จ → บันทึก `raw` · `total` · `n_items` · `sum_items` · `conf_pct` · `parsed_items` · `upstream` · `request_id` · `status = original_status = evaluateStatus(answer)`
- กู้คืนหลัง `web` รีสตาร์ต: รายการ `PROCESSING` ที่ `lease_until < now()` ถูกส่งต่อด้วย `attempts` เดิม (ถ้าครบ 3 แล้ว → `ERROR`) จึงไม่มีรายการค้างตลอดไปและไม่เกิน 3 ครั้ง

### 6.5 `data-state` ของ `upstream-row`
- แถวตั้งต้น: โหมดจำลอง resolve `mock-ai-0:8001` และ `mock-ai-1:8002` เป็นที่อยู่ที่ NGINX จะรายงาน · โหมด GPU `127.0.0.1:8001` · `127.0.0.1:8002` · ที่อยู่ใหม่ที่เห็นใน `X-Upstream` เพิ่มแถวอัตโนมัติ
- ได้คำตอบ HTTP จาก upstream (รวม 500) → `response_count += 1` · `last_response_at = now()` · สำเร็จตั้ง `last_ok_at` `last_ok = true` · ล้มตั้ง `last_fail_at` `last_ok = false`
- `X-Upstream` มีหลายที่อยู่ (NGINX ลองซ้ำ) → ที่อยู่ก่อนหน้าบันทึกว่าล้ม · ที่อยู่สุดท้ายนับคำตอบ
- `down` เมื่อ (ก) คำขอล่าสุดที่ส่งไป upstream นั้นล้มเหลว หรือ (ข) ไม่มีคำตอบจาก upstream นั้นใน 30 วินาทีล่าสุดขณะที่ upstream อื่นมี · มิฉะนั้น `up`
- `telemetry-pending` = P ของข้อ 6.2 (query เดียวกัน)

## 7. ข้อกำหนดของเว็บเพื่อการตรวจ (5 ส่วน)

### ส่วนที่ 1 · การเปิดระบบ
```bash
cd hw/app
cp .env.example .env
docker compose up -d --build
```
- `GET http://127.0.0.1:3430/api/health` → `200 {"status":"ok"}` ภายใน 600 วินาที โดยไม่ต้องแก้ไฟล์ใด
- `.env.example`: `AI_MODE=mock` · `ENABLE_TEST_API=1` · `TEST_KEY=hw-test-key` · `BUG_MODE=0` · `MOCK_DELAY_MS=200` · `STUDENT_TAG=hw-56b-y7d6wx` (และ `AI_BASE_URL=http://nginx:8080` · `AI_API_KEY=change-me` สำหรับโหมดจำลอง)
- service ใน `docker-compose.yml`: `web` · `db` · `nginx` · `mock-ai-0` · `mock-ai-1`
- NGINX โหมดจำลองใช้ `least_conn` + Failover และรูปแบบล็อกตามข้อ 5.5 (ช่องสุดท้าย `hw-56b-y7d6wx`) เขียนที่ `hw/app/logs/nginx_access.log`
- ชุด 30 รายการได้สถานะสุดท้ายครบภายใน 60 วินาที (8 worker × `MOCK_DELAY_MS` 200 ms ≈ 1 วินาที)

### ส่วนที่ 2 · บัญชีทดสอบ
รหัสผ่านทุกบัญชี `Hw-test-pass` (เฉพาะโหมดจำลอง · seed ตอนเริ่ม `db`)

| ชื่อผู้ใช้ | บทบาท | หน่วยงาน |
|---|---|---|
| `staff1` | ผู้ส่งงาน | `U1` แผนกขาย |
| `staff2` | ผู้ส่งงาน | `U2` แผนกที่ปรึกษา |
| `reviewer1` | ผู้ตรวจทาน | ทุกหน่วยงาน |
| `admin1` | ผู้ดูแลระบบ | — |

### ส่วนที่ 3 · ตัวประมวลผลจำลองและ API ทดสอบ
- `mock-ai-0` (`:8001`) · `mock-ai-1` (`:8002`) ใช้ API contract ข้อ 5 (`POST /v1/chat/completions` · `GET /v1/models`) · หน่วงตาม `MOCK_DELAY_MS` ต่อคำขอ
- อ่านชื่อไฟล์จาก `X-Item-Filename` ด้วย regex `^i([0-9]+)_s([0-9]+)_t([0-9]+)(?=[_.]|$)` (มีข้อความต่อท้ายได้ เช่น `i2_s21000_t21000_a.jpg`) · ชื่อแบบอื่น = `i2_s21000_t21000`
- สร้าง `message.content` = `{"items": [...], "total": "<T>"}` ที่มี I รายการ ราคารวม S (I − 1 รายการแรกราคา ⌊S ÷ I⌋ รายการสุดท้ายรับเศษ · I = 0 → `"items": []`) · `t0` → `"total": null`
- `logprobs`: token ของค่า `total` 1 token ที่ `logprob` = ln(0.905) ≈ −0.0998 · token อื่น 0.0 → `conf_pct` = ⌊0.905 × 100⌋ = **90** ทุกใบตามไฟล์โจทย์ · `usage.completion_tokens` = จำนวน token ที่สร้าง · `finish_reason = "stop"`
- ชื่อมี `poison` → 500 ทุกครั้ง · มี `fail2` → 500 เมื่อ `X-Attempt` = 1 หรือ 2 แล้วตอบปกติเมื่อ 3
- API ทดสอบ (เมื่อ `ENABLE_TEST_API=1` และ header `X-Test-Key: hw-test-key` · ไม่ตรง → 403 · `ENABLE_TEST_API≠1` → 404):

| API | ผล |
|---|---|
| `POST /api/test/reset` | หยุดหยิบงานและรอคำขอที่ส่งอยู่จบ · ลบ items · batches · overrides · ล้าง `upstream_stats` · คงบัญชี · `paused = false` · `next_seq = 1` (เลขล่าสุดกลับเป็น 0 · รายการแรกหลัง reset ได้ `data-seq` 1) · `consecutive_urgent = 0` |
| `POST /api/test/dispatcher` `{"paused": true}` หรือ `{"paused": false}` | หยุดหรือเปิด Dispatcher (รายการที่หยิบแล้วส่งต่อจนจบ) |

### ส่วนที่ 4 · หน้าเว็บ · `data-testid` · `data-*`

| หน้า | เส้นทาง | `data-testid` |
|---|---|---|
| เข้าสู่ระบบ | `/login` | `login-username` · `login-password` · `login-submit` · `login-error` |
| ส่งงาน | `/submit` | `submit-files` (input type=file multiple · accept `.jpg,.jpeg,.png`) · `submit-urgent` (checkbox) · `submit-send` · `submit-error` |
| ผล | `/results` | `result-row` · ปุ่ม `override-open` (เฉพาะผู้ตรวจทาน) |
| แก้ผล | กล่องโต้ตอบ | `override-status` (select `OK` `WARN` `ALERT` `INVALID`) · `override-reason` · `override-submit` · `override-error` |
| รายงานรายวัน | `/report` | `report-date` (input type=date) · `report-row` · `report-export-csv` |
| สถานะระบบ | `/telemetry` | `telemetry-pending` · `upstream-row` |
| ทุกหน้า | — | `build-stamp`: `STUDENT_TAG` · `AI_MODE` · commit สั้น · เวลา UTC ของเซิร์ฟเวอร์ (โหมด GPU เพิ่ม instance id ของ Vast.ai) |

| องค์ประกอบ | แอตทริบิวต์ |
|---|---|
| `result-row` | `data-item` (ชื่อไฟล์) · `data-unit` · `data-urgent` (`true`/`false`) · `data-status` · `data-original-status` · `data-seq` (ว่างเมื่อยังไม่ถูกหยิบ) · `data-attempts` (0–3) · `data-upstream` · `data-request-id` · (เพิ่มเอง: `data-total` · `data-n-items` · `data-sum-items` · `data-conf-pct`) |
| `report-row` | `data-unit` · `data-ok-rate` (`80.0` หรือ `NA`) · `data-alert` (`red`/`none`) · `data-total` · `data-n-ok` · `data-n-warn` · `data-n-alert` · `data-n-invalid` · `data-n-error` |
| `upstream-row` | `data-upstream` (ค่าเดียวกับ `X-Upstream`) · `data-state` (`up`/`down`) · `data-count` (จำนวนคำตอบตั้งแต่ reset) |

- `/results` แสดงทุกรายการที่มีสิทธิ์ในหน้าเดียว (≥ 300 แถว) ใหม่อยู่บน
- `/report` เปิดมาเป็นวันนี้ตาม Asia/Bangkok · `total` = รายการที่ได้สถานะสุดท้ายแล้ว (OK + WARN + ALERT + INVALID + ERROR) · แผนกที่ไม่มีรายการยังมีแถว (`data-ok-rate="NA"`)
- การปฏิเสธแสดงใน `submit-error` / `override-error` และไม่บันทึกรายการใด · G6 ตอบ 429 + `Retry-After` ที่ API ส่งชุด
- ผู้ใช้ไม่มีสิทธิ์ → redirect `/login` หรือ 403 · หน้าเว็บไม่ฮาร์ดโค้ดเพดาน ตรวจที่ API เท่านั้น
- สิทธิ์ตามหน้า: `/submit` ผู้ส่งงาน · `/results` ผู้ส่งงาน (แผนกตัวเอง) และผู้ตรวจทาน · `/report` ผู้ตรวจทาน · `/telemetry` ผู้ดูแลระบบ

### ส่วนที่ 5 · รองรับชุดทดสอบของผู้สอน (V1–V17)

| รหัส | ออกแบบให้ผ่านด้วย |
|---|---|
| V1 | `/api/health` · seed 4 บัญชี · `login-error` เมื่อรหัสผิด · ไฟล์ `lunch.jpg` → `OK` (ค่าตั้งต้น `i2_s21000_t21000`) |
| V2–V5 | `evaluateStatus` ข้อ 4.2 ตรงตารางค่าขอบ R1–R4 · mock สร้าง T · I · S ตามชื่อไฟล์ |
| V6 | ลำดับ G7 ใน `evaluateStatus` (`i0_s0_t600000` → `ALERT` · `i0_s0_t0` → `INVALID`) |
| V7 | ตรวจ G1 · G2 ใน API ก่อน INSERT |
| V8 | ตรวจ G3 · `data-urgent` จาก `items.urgent` |
| V9 | claim transaction ข้อ 6.3 · `data-seq` |
| V10 | `X-Attempt` + ข้อ 6.4 |
| V11 | advisory lock + ข้อ 6.2 · `Retry-After: 60` ที่ P + n = 201 |
| V12 | API แก้ผลตรวจ role และความยาวเหตุผลด้วย code point (`[...reason.trim()].length ≥ 10`) · เก็บ `original_status` |
| V13 | รายงานคิดจากสถานะหลังแก้ · ปัดครึ่งขึ้นด้วยจำนวนเต็ม · CSV สร้างจาก query เดียวกับ `report-row` |
| V14 | middleware ตรวจ role ทุก route และทุก API |
| V15 | `least_conn` 2 mock · `upstream_stats` |
| V16 | `proxy_next_upstream error timeout non_idempotent` + `proxy_connect_timeout 2s` + `max_fails=1` |
| V17 | `BUG_MODE=1` ทำให้ 3 กติกาผิดที่ค่าขอบ (ดู BUGS-SECRET.md) |

## 8. โครงโค้ดใต้ `hw/app/`

```text
hw/app/
├── docker-compose.yml    web · db · nginx · mock-ai-0 · mock-ai-1
├── .env.example
├── web/                  Next.js · lib/answer.ts · lib/rules.ts · lib/dispatcher.ts · lib/report.ts
│                         app/(login|submit|results|report|telemetry) · app/api/(batches|override|report|test|health)
├── nginx/                nginx.conf (mock) · gpu/nginx.conf · gpu/nginx_c1.conf · gpu/nginx_c2.conf
├── mock-ai/              FastAPI · OpenAI chat completions จากชื่อไฟล์ i<I>_s<S>_t<T>
├── dashboard/            Live Training Dashboard 1280 × 720 + สคริปต์ Playwright จับภาพทุก 20 วินาที
├── logs/                 nginx_access.log (mount)
└── ai/
    ├── train/            prepare_data.py (CORD-v2 split train 800 · validation 100 · ไม่แตะ split test)
    │                     train_lora.py (Qwen3-VL-2B + LoRA · seed 2029947805 · ≤ 60 นาที) · เป้าหมายเป็น JSON ตามหัวข้อ 4
    ├── serve/            start_c1.sh · start_c2.sh · start_c3.sh (vLLM 8001 · 8002) · install_nginx.sh
    ├── eval/             answer.py (ตรรกะเดียวกับ answer.ts) · eval_hidden.py (ORDER · 4 คำขอพร้อมกัน · ผ่าน :8080 · baseline และ trained) · eval_val.py
    └── loadgen/          loadgen.py (closed-loop · stream · ขั้น 1 … 512 · warm-up 10 + วัด 60 วินาที) · failover.py
```

- เป้าหมายการเทรนสร้างจาก `ground_truth`: `gt_parse.menu` (list หรือ object เดียว) → `items` (ชื่อ · จำนวน · `price`) และ `gt_parse.total.total_price` → `total` เป็นข้อความตามที่พิมพ์ในใบ
- `answer.ts` และ `answer.py` ใช้ชุดทดสอบเดียวกันใน [TEST-DATA.md](TEST-DATA.md) ข้อ 3 เพื่อให้ `answer` ที่เว็บคิดและที่ `predictions.jsonl` คิดตรงกัน (K9 คำนวณซ้ำจาก `raw`)
