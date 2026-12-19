// web/app/results/page.tsx — ผลการอ่านใบเสร็จ (FR-10 · FR-11 · FR-19 · FR-20 · US-07 – US-15 · US-25 · US-26)
// สิทธิ์: ผู้ส่งงาน (เห็นเฉพาะแผนกตัวเอง) และผู้ตรวจทาน (ทุกแผนก) · ผู้ดูแลระบบเปิดไม่ได้ (G12)
// ข้อมูลจาก listResults() ของ B08 (query เดียวกับ GET /api/results) · ทุกรายการในหน้าเดียว ใหม่อยู่บน ไม่แบ่งหน้า
// result-row: data-item · data-unit · data-urgent · data-status · data-original-status · data-seq (ว่างเมื่อยังไม่ถูกหยิบ)
//             data-attempts · data-upstream · data-request-id · data-total · data-n-items · data-sum-items · data-conf-pct
// ปุ่ม override-open เฉพาะผู้ตรวจทาน → กล่องแก้ผล (OverrideDialog) POST /api/override
import { requirePage } from '../_ui/auth';
import AutoRefresh from '../_ui/AutoRefresh';
import { STATUS_LABEL, fmtMoney, fmtTime, unitName } from '../_ui/labels';
import { listResults, type ResultRow } from '../api/_lib/queries';
import OverrideDialog from './OverrideDialog';

export const dynamic = 'force-dynamic';

const STATUS_ORDER = ['QUEUED', 'PROCESSING', 'OK', 'WARN', 'ALERT', 'INVALID', 'ERROR'];

/** ค่า data-* : null/undefined → "" */
function attr(v: string | number | null | undefined): string {
  return v === null || v === undefined ? '' : String(v);
}

interface ParsedItem {
  name?: unknown;
  qty?: unknown;
  cnt?: unknown;
  price?: unknown;
}

function parsedList(v: unknown): ParsedItem[] {
  if (Array.isArray(v)) return v.filter((x) => x && typeof x === 'object') as ParsedItem[];
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.items)) return parsedList(o.items);
    return [o as ParsedItem];
  }
  return [];
}

function text(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** ข้อความผิดพลาดสำหรับผู้ใช้ · ไม่แสดงข้อความดิบของ upstream/NGINX (อาจมี HTML และเวอร์ชันซอฟต์แวร์) (EXP-10 · EXP-16) */
function friendlyError(raw: string): string {
  const m = /HTTP\s+(\d{3})/.exec(raw);
  const code = m ? Number(m[1]) : null;
  if (code === 502 || code === 503 || code === 504 || /ECONNREFUSED|fetch failed|ENOTFOUND/i.test(raw))
    return 'บริการอ่านใบเสร็จไม่พร้อมชั่วคราว ระบบลองซ้ำครบแล้ว กรุณาส่งใบนี้ใหม่ภายหลัง';
  if (/timeout|abort/i.test(raw)) return 'บริการอ่านใบเสร็จตอบช้าเกิน 60 วินาที กรุณาส่งใบนี้ใหม่ภายหลัง';
  if (code !== null && code >= 500) return 'บริการอ่านใบเสร็จอ่านรูปนี้ไม่สำเร็จ กรุณาตรวจรูปแล้วส่งใหม่';
  if (code !== null) return `บริการอ่านใบเสร็จปฏิเสธคำขอ (รหัส ${code}) กรุณาส่งใบนี้ใหม่`;
  return 'อ่านใบเสร็จไม่สำเร็จ กรุณาส่งใบนี้ใหม่ภายหลัง';
}

function Details({ r }: { r: ResultRow }) {
  const items = parsedList(r.parsed_items);
  const hasMore = items.length > 0 || r.raw_text || r.last_error || r.overrides.length > 0;
  if (!hasMore) return <span className="muted">—</span>;
  return (
    <details className="details">
      <summary>ดู</summary>
      {items.length > 0 && (
        <table className="mini" data-testid="parsed-items">
          <thead>
            <tr>
              <th>รายการ</th>
              <th>จำนวน</th>
              <th>ราคา</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i}>
                <td>{text(it.name)}</td>
                <td>{text(it.qty ?? it.cnt)}</td>
                <td>{text(it.price)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {r.last_error && (
        <p className="small">
          ข้อผิดพลาดล่าสุด: {friendlyError(r.last_error)}
        </p>
      )}
      {r.raw_text && (
        <pre className="raw" data-testid="raw-text">
          {r.raw_text}
        </pre>
      )}
      {r.overrides.length > 0 && (
        <div data-testid="override-history">
          <p className="small strong">ประวัติการแก้ผล</p>
          <ol className="small">
            {r.overrides.map((o, i) => (
              <li key={i} data-testid="override-history-row" data-reviewer={o.reviewer} data-old-status={o.old_status} data-new-status={o.new_status}>
                {fmtTime(o.created_at)} · {o.reviewer} แก้ {o.old_status} → {o.new_status} · เหตุผล: {o.reason}
              </li>
            ))}
          </ol>
        </div>
      )}
    </details>
  );
}

export default async function ResultsPage() {
  const s = await requirePage('/results', ['staff', 'reviewer']);
  const rows = await listResults(s);
  const canOverride = s.role === 'reviewer';
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const inFlight = (counts.get('QUEUED') ?? 0) + (counts.get('PROCESSING') ?? 0);

  return (
    <section className="card wide">
      <AutoRefresh enabled={inFlight > 0} intervalMs={2000} />
      <h1>ผลการอ่านใบเสร็จ</h1>
      <p className="muted">
        {s.role === 'staff' ? `เฉพาะใบเสร็จของ ${unitName(s.unit)}` : 'ใบเสร็จทุกแผนก'} · ทั้งหมด{' '}
        <strong data-testid="results-count" data-count={rows.length}>
          {rows.length.toLocaleString('en-US')}
        </strong>{' '}
        ใบ · รายการใหม่อยู่บน
        {inFlight > 0 && ` · กำลังประมวลผล ${inFlight} ใบ (หน้านี้อัปเดตเอง)`}
      </p>
      <ul className="chips" data-testid="results-summary">
        {STATUS_ORDER.filter((k) => counts.has(k)).map((k) => (
          <li key={k} className={`badge st-${k}`} data-status={k} data-count={counts.get(k)}>
            {STATUS_LABEL[k]} {counts.get(k)}
          </li>
        ))}
      </ul>
      {rows.length === 0 ? (
        <p className="muted" data-testid="results-empty">
          ยังไม่มีใบเสร็จ
        </p>
      ) : (
        <div className="table-wrap">
          <table className="grid" data-testid="results-table">
            <thead>
              <tr>
                <th title="ลำดับที่ระบบหยิบไปอ่าน">ลำดับหยิบ</th>
                <th>ไฟล์</th>
                <th>แผนก</th>
                <th>ด่วน</th>
                <th>สถานะ</th>
                <th className="num">ยอดรวม (T)</th>
                <th className="num">จำนวนรายการ (I)</th>
                <th className="num">ผลรวมราคา (S)</th>
                <th className="num">ความมั่นใจ</th>
                <th className="num">ครั้งที่ส่ง</th>
                <th>เครื่องอ่าน</th>
                <th>เวลาส่ง</th>
                <th>รายละเอียด</th>
                {canOverride && <th>แก้ผล</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const changed = r.original_status !== null && r.original_status !== r.status;
                return (
                  <tr
                    key={r.id}
                    data-testid="result-row"
                    data-id={r.id}
                    data-batch={r.batch_id}
                    data-item={r.filename}
                    data-unit={attr(r.unit)}
                    data-urgent={r.urgent ? 'true' : 'false'}
                    data-status={r.status}
                    data-original-status={attr(r.original_status)}
                    data-seq={attr(r.seq)}
                    data-attempts={attr(r.attempts ?? 0)}
                    data-upstream={attr(r.upstream)}
                    data-request-id={attr(r.request_id)}
                    data-total={attr(r.total)}
                    data-n-items={attr(r.n_items)}
                    data-sum-items={attr(r.sum_items)}
                    data-conf-pct={attr(r.conf_pct)}
                    className={`row-${r.status}`}
                  >
                    <td className="num">{r.seq ?? '—'}</td>
                    <td className="file" title={r.filename}>
                      {r.filename}
                    </td>
                    <td>{r.unit ?? '—'}</td>
                    <td>{r.urgent ? <span className="badge urgent">ด่วน</span> : 'ปกติ'}</td>
                    <td>
                      <span className={`badge st-${r.status}`}>{STATUS_LABEL[r.status] ?? r.status}</span>{' '}
                      <span className="code">{r.status}</span>
                      {changed && (
                        <div className="small muted">
                          เดิม: {r.original_status} (แก้แล้ว)
                        </div>
                      )}
                    </td>
                    <td className="num">{fmtMoney(r.total)}</td>
                    <td className="num">{r.n_items ?? '—'}</td>
                    <td className="num">{fmtMoney(r.sum_items)}</td>
                    <td className="num">{r.conf_pct === null || r.conf_pct === undefined ? '—' : `${r.conf_pct}%`}</td>
                    <td className="num">{r.attempts ?? 0}</td>
                    <td className="code small">{r.upstream ?? '—'}</td>
                    <td className="small">{fmtTime(r.created_at)}</td>
                    <td>
                      <Details r={r} />
                    </td>
                    {canOverride && (
                      <td>
                        <OverrideDialog itemId={r.id} filename={r.filename} status={r.status} />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
