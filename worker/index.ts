import { addFromText, createTask } from '../shared/ops';
import type { Change } from '../shared/types';
import { clearCookie, guardPost, hasBearer, login, MIN_KEY, session, sessionCookie, usable } from './auth';
import { applyChanges, changesSince, edit, meta, rejection } from './data';
import { HttpError, json, readJson, type Env } from './env';
import { mcp } from './mcp';
import { pageTitle, publicUrl, tidy } from './title';

const MAX_CHANGES = 200;

/** A request body that must be a JSON object, not null, a list or a bare value. */
async function readObject(request: Request, limit?: number): Promise<Record<string, unknown>> {
  const body = await readJson(request, limit);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(400, 'Body must be a JSON object.');
  return body as Record<string, unknown>;
}

/** Adds one item to the Inbox from a share sheet or shortcut. */
async function capture(request: Request, env: Env) {
  const body = await readObject(request, 100_000);
  const field = (k: string, max: number) => (typeof body[k] === 'string' ? (body[k] as string).slice(0, max).trim() : '');
  let url = field('url', 2000);
  let text = field('text', 4000) || field('title', 500);
  // Share sheets often put the link inside the text.
  if (!url) {
    const found = /https?:\/\/\S+/.exec(text)?.[0];
    if (found) {
      url = found;
      text = text.replace(found, '').trim();
    }
  }
  if (url && !/^https?:\/\//i.test(url)) url = '';
  if (!url && !text) throw new HttpError(400, 'Send text or url.');
  const note = field('note', 5000);
  const title = url ? tidy(text) || (publicUrl(url) ? await pageTitle(url) : '') || url : '';
  const ids = await edit(env.DB, (d, ctx) => (url
    ? [createTask(d, ctx, { title: title === url ? url : `[${title}](${url.replace(/\)/g, '%29').replace(/\s/g, '%20')})`, description: note }, 'top')]
    : addFromText(d, ctx, text.replace(/\n+/g, ' '), { description: note }, 'top', true)), ['tasks', 'projects', 'sections', 'labels']);
  return json({ ok: true, added: ids.length, title: url ? title : text });
}

async function api(request: Request, env: Env, path: string): Promise<Response> {
  const method = request.method;
  if (path === '/api/session' && method === 'GET') {
    const left = await session(request, env);
    // Using the app keeps you signed in.
    const headers: Record<string, string> = left && left < 60 && usable(env.APP_KEY) ? { 'set-cookie': await sessionCookie(request, env.APP_KEY) } : {};
    return json({ signedIn: left > 0, configured: usable(env.APP_KEY), minKey: MIN_KEY }, 200, headers);
  }
  if (method !== 'POST') throw new HttpError(405, 'Use POST.');

  if (path === '/api/capture' && request.headers.has('authorization')) {
    if (!(await hasBearer(request, env.CAPTURE_KEY, env.APP_KEY))) throw new HttpError(401, 'Not authorised.');
    return capture(request, env);
  }

  guardPost(request);
  if (path === '/api/login') {
    const { key } = await readObject(request, 2000);
    return json({ ok: true }, 200, { 'set-cookie': await login(request, env, key) });
  }
  if (path === '/api/logout') return json({ ok: true }, 200, { 'set-cookie': clearCookie(request) });

  if (!(await session(request, env))) throw new HttpError(401, 'Sign in first.');

  if (path === '/api/sync') {
    const body = await readObject(request);
    const changes = Array.isArray(body.changes) ? body.changes : [];
    if (changes.length > MAX_CHANGES) throw new HttpError(413, `Send at most ${MAX_CHANGES} changes at once.`);
    // An item that cannot be stored never blocks the ones behind it, and the device is told.
    const rejected: { index: number; reason: string }[] = [];
    const good = changes.filter((change, index): change is Change => {
      const reason = rejection(change);
      if (reason) rejected.push({ index, reason });
      return !reason;
    });
    const canonical = await applyChanges(env.DB, good, body.now);
    const cursor = Number.isSafeInteger(body.cursor) && (body.cursor as number) > 0 ? (body.cursor as number) : 0;
    const [page, { serverId }] = [await changesSince(env.DB, cursor), await meta(env.DB)];
    return json({ ...page, serverId, canonical, rejected, now: Date.now() });
  }
  if (path === '/api/title') {
    const { url } = await readObject(request, 5000);
    return json({ title: typeof url === 'string' ? await pageTitle(url) : '' });
  }
  if (path === '/api/capture') return capture(request, env);
  throw new HttpError(404, 'Not found.');
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    try {
      if (pathname === '/mcp' || pathname === '/mcp/') return await mcp(request, env);
      if (pathname.startsWith('/api/')) return await api(request, env, pathname);
      // Without this, the app's own page would answer and confuse sign-in discovery.
      if (pathname.startsWith('/.well-known/')) return json({ error: 'Not found.' }, 404);
      return env.ASSETS.fetch(request);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong on the server.' }, 500);
    }
  },
};
