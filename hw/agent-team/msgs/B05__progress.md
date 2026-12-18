## B05 · 2026-12-18 — เสร็จ
- web/lib/rules.ts: evaluateStatus (R1–R4+G7, BigInt) · bugMode()/r1Limit()/r2Slack()/urgentMax() อ่าน env ทุกครั้ง · G3 urgentBatchAllowed · G6 normalQueueAccepts/retryAfterSeconds/queueFullMessage · G8 checkOverride · G9/G10 okRateTenths/formatOkRate/isRed/reportRow/countStatuses/bangkokDate/bangkokDayRange
- web/lib/rules.test.ts: node --test web/lib/rules.test.ts → 58/58 pass (BUG_MODE=0) · BUG_MODE=1 → ตกเฉพาะ TC-R1-2, R2-2, R2-5, R2-7x/8x(เท่ากับ), MOCK-2x, G3-2
