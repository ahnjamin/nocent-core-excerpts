// 요청 횟수 제한: 한 창(window) 안에 max 번까지. 프로세스 안 메모리라 서버가 한 대일 때 맞다.
// ponytail: 서버가 여러 대가 되면 DB 나 Redis 로. 서버를 다시 켜면 셈이 0 으로 돌아간다 (제한이 느슨해지는 쪽이라 안전)
type Bucket = { n: number; reset: number };
const g = globalThis as unknown as { __rl?: Map<string, Bucket> };
const buckets = (g.__rl ??= new Map<string, Bucket>());

/** true = 통과, false = 너무 많이 불렀다. key 는 '종류:누구' 로 */
export function rateLimit(key: string, max: number, windowMs: number, now = Date.now()) {
  if (buckets.size > 50_000) for (const [k, b] of buckets) if (b.reset <= now) buckets.delete(k);   // 쌓이지 않게
  const b = buckets.get(key);
  if (!b || b.reset <= now) { buckets.set(key, { n: 1, reset: now + windowMs }); return true; }
  return ++b.n <= max;
}

/**
 * 요청한 쪽 IP. 사이트는 Caddy 뒤(127.0.0.1)에서만 열려서 X-Forwarded-For 는 Caddy 가 채운다.
 * 여러 개면 맨 뒤(가장 가까운 앞단이 본 주소)를 쓴다: 앞쪽은 요청한 쪽이 꾸며 보낼 수 있다
 */
export const clientIp = (h: Headers) => h.get('x-forwarded-for')?.split(',').at(-1)?.trim() || h.get('x-real-ip') || 'unknown';
