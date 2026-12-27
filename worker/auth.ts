import { HttpError, type Env } from './env';

const DAY = 86_400_000;
const SESSION_DAYS = 90;
const COOKIE = 'dwt_session';
export const MIN_KEY = 16;
const encoder = new TextEncoder();

async function hmac(key: string | Uint8Array, message: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? encoder.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, encoder.encode(message)));
  return btoa(String.fromCharCode(...mac)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

let comparer: Uint8Array | undefined;
/** Compares secrets through a random-keyed hash, so response time tells an attacker nothing. */
export async function same(a: string, b: string) {
  comparer ??= crypto.getRandomValues(new Uint8Array(32));
  return (await hmac(comparer, a)) === (await hmac(comparer, b));
}

export const usable = (key: string | undefined): key is string => typeof key === 'string' && key.length >= MIN_KEY;

export async function hasBearer(request: Request, ...keys: (string | undefined)[]) {
  const given = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!given) return false;
  for (const key of keys) if (usable(key) && (await same(given, key))) return true;
  return false;
}

function cookieHeader(request: Request, value: string, maxAge: number) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

export async function sessionCookie(request: Request, appKey: string) {
  const expires = Date.now() + SESSION_DAYS * DAY;
  return cookieHeader(request, `${expires}.${await hmac(appKey, `session.${expires}`)}`, (SESSION_DAYS * DAY) / 1000);
}

export const clearCookie = (request: Request) => cookieHeader(request, '', 0);

/** Days left on a valid session, or 0. Changing APP_KEY signs every device out. */
export async function session(request: Request, env: Env): Promise<number> {
  if (!usable(env.APP_KEY)) return 0;
  const found = new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d+)\\.([A-Za-z0-9_-]+)`).exec(request.headers.get('cookie') ?? '');
  if (!found) return 0;
  const [, expires, mac] = found;
  if (Number(expires) < Date.now() || !(await same(mac, await hmac(env.APP_KEY, `session.${expires}`)))) return 0;
  return (Number(expires) - Date.now()) / DAY;
}

/** Stops another website from posting with your cookie. */
export function guardPost(request: Request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new HttpError(415, 'Send JSON.');
  const origin = request.headers.get('origin');
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch { /* "null" and junk fail below */ }
    if (host !== (request.headers.get('host') ?? new URL(request.url).host)) throw new HttpError(403, 'Wrong origin.');
  }
}

const WINDOW = 15 * 60_000;
const MAX_FAILURES = 10;

export async function login(request: Request, env: Env, key: unknown) {
  if (!usable(env.APP_KEY)) throw new HttpError(503, `Set APP_KEY (at least ${MIN_KEY} characters) on the server first.`);
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  const since = Date.now() - WINDOW;
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ?1 AND at > ?2').bind(ip, since).first<{ n: number }>();
  if ((row?.n ?? 0) >= MAX_FAILURES) throw new HttpError(429, 'Too many tries. Wait 15 minutes.');
  if (typeof key !== 'string' || key.length > 200 || !(await same(key, env.APP_KEY))) {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM login_attempts WHERE at <= ?1').bind(since),
      env.DB.prepare('INSERT INTO login_attempts (ip, at) VALUES (?1, ?2)').bind(ip, Date.now()),
    ]);
    throw new HttpError(401, 'That key does not match.');
  }
  // A correct key clears your own earlier typos, so they do not count against you later.
  await env.DB.prepare('DELETE FROM login_attempts WHERE ip = ?1').bind(ip).run();
  return sessionCookie(request, env.APP_KEY);
}
