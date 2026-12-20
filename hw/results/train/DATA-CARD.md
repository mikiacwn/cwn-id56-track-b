# DATA-CARD · CORD-v2 · `hw-56b-y7d6wx`

- Source: [`naver-clova-ix/cord-v2`](https://huggingface.co/datasets/naver-clova-ix/cord-v2) · CC BY 4.0
- Used: split `train` (all 800 receipts) for training · split `validation` (all 100) for validation and checkpoint selection · **split `test` is never downloaded or used**
- Files fetched: `data/train-*.parquet` · `data/validation-*.parquet` only · seed 2029947805 (training order)
- Target per receipt (DESIGN 8): `{"items": [{"name", "qty", "price"}], "total"}` from `gt_parse.menu` (list, or 1 object) and `gt_parse.total.total_price` (text as printed, null if missing)
- Truth (PROBLEM 6): T = to_int(total_price) · I = number of menu items · S = sum of to_int(price)

## Counts

| split | receipts | items (sum of I) | total present | total null | S = T | I = 1 |
|---|---|---|---|---|---|---|
| train | 800 | 2105 | 779 | 21 | 405 | 346 |
| validation | 100 | 221 | 98 | 2 | 53 | 46 |
| **total** | **900** | | | | | |

## Items per receipt (I)

| split | 0 | 1 | 2-3 | 4-6 | 7-10 | 11+ |
|---|---|---|---|---|---|---|
| train | 0 | 346 | 288 | 118 | 27 | 21 |
| validation | 0 | 46 | 38 | 12 | 3 | 1 |

## Total amount (T, receipts with a total)

| split | min | median | max | < 50,000 | 50,000–199,999 | ≥ 200,000 | ≥ 500,000 (R1) |
|---|---|---|---|---|---|---|---|
| train | 3,100 | 49,000 | 5,583,455,800 | 394 | 239 | 146 | 84 |
| validation | 6,000 | 42,250 | 7,000,000 | 53 | 31 | 14 | 4 |

## Image size (pixels, original)

| split | width median | height median | long side min | long side max |
|---|---|---|---|---|
| train | 864 | 1296 | 364 | 4224 |
| validation | 864 | 1296 | 648 | 4224 |

Target length (characters): median 144 · max 1348
