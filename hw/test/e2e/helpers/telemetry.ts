import { Page, expect } from '@playwright/test';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { readData } from './results';

export type Upstream = { upstream: string; state: string; count: number };

export async function readTelemetry(page: Page): Promise<{ pending: number; upstreams: Upstream[] }> {
  await page.goto('/telemetry');
  const pendingEl = page.getByTestId('telemetry-pending');
  await expect(pendingEl).toBeVisible();
  const txt = ((await pendingEl.textContent()) ?? '').replace(/[^\d]/g, '');
  const raw = await readData(page.getByTestId('upstream-row'));
  return {
    pending: Number(txt),
    upstreams: raw.map((d) => ({
      upstream: d['data-upstream'] ?? '',
      state: d['data-state'] ?? '',
      count: Number(d['data-count'] ?? 'NaN'),
    })),
  };
}

/** hw/app (สัมพันธ์กับโฟลเดอร์ e2e: ../../app) */
export const APP_DIR = path.resolve(__dirname, '..', '..', '..', 'app');
export const NGINX_LOG = path.join(APP_DIR, 'logs', 'nginx_access.log');

/** อ่าน nginx_access.log (รูปแบบ hw: request_id|msec|upstream_addr|...) คืน map request_id → upstream_addr */
export function readNginxLog(): { lines: string[]; byRequestId: Map<string, string>; upstreams: Set<string> } {
  const txt = fs.existsSync(NGINX_LOG) ? fs.readFileSync(NGINX_LOG, 'utf8') : '';
  const lines = txt.split('\n').filter((l) => l.includes('|'));
  const byRequestId = new Map<string, string>();
  const upstreams = new Set<string>();
  for (const l of lines) {
    const f = l.split('|');
    byRequestId.set(f[0], f[2] ?? '');
    // upstream_addr อาจเป็น "a:port, b:port" เมื่อ failover
    for (const a of (f[2] ?? '').split(',').map((s) => s.trim()).filter((s) => s && s !== '-')) upstreams.add(a);
  }
  return { lines, byRequestId, upstreams };
}

/** docker compose -f hw/app/docker-compose.yml <args> (ใช้เมื่อ ALLOW_DOCKER=1 เท่านั้น) */
export function compose(...args: string[]): string {
  return execFileSync('docker', ['compose', '-f', path.join(APP_DIR, 'docker-compose.yml'), ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 120_000,
  });
}
