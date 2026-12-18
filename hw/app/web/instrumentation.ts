// เริ่ม Outbox Dispatcher ตอน server เริ่ม (DISPATCHER_ENABLED=0 ปิดตอน build)
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.DISPATCHER_ENABLED !== '0') {
    const { ensureDispatcherStarted } = await import('./lib/dispatcher');
    ensureDispatcherStarted();
  }
}
