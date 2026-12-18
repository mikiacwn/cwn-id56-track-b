// web/app/api/_lib/db.ts — PostgreSQL pool ของ API routes (B08)
// ใช้ globalThis เก็บ pool เดียวต่อ process (Next.js dev hot-reload ไม่สร้าง pool ซ้ำ)
import { Pool, type PoolClient, type QueryResultRow } from 'pg';

const g = globalThis as unknown as { __receiptrushApiPool?: Pool };

export function pool(): Pool {
  if (!g.__receiptrushApiPool) {
    g.__receiptrushApiPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.API_DB_POOL_MAX ?? 10),
    });
    // ข้อผิดพลาดของ client ที่ว่างอยู่ใน pool ต้องไม่ทำให้ process ล้ม
    g.__receiptrushApiPool.on('error', (err) => console.error('[api/db] idle client error', err));
  }
  return g.__receiptrushApiPool;
}

export async function query<T extends QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const r = await pool().query<T>(text, params as any[]);
  return r.rows;
}

/** BEGIN … COMMIT · ถ้า fn throw → ROLLBACK แล้ว throw ต่อ */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool().connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    try { await c.query('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  } finally {
    c.release();
  }
}

/** ใช้ throw ภายใน tx() เพื่อ ROLLBACK แล้วตอบ HTTP ตามที่กำหนด */
export class HttpError extends Error {
  constructor(public status: number, message: string, public headers: Record<string, string> = {}) {
    super(message);
  }
}
