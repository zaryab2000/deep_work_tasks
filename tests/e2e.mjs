// End to end: a real server with an empty throwaway database, real Chromium, the real MCP client,
// and the Deep Cycle extension when it is available.
//   CHROMIUM=/path   use a browser other than Playwright's own
//   DEEP_CYCLE=/path the extension folder (default ../deep_work or ../deep_work_timer)
//   SHOTS=/path      save screenshots there
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { chromium } from 'playwright';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const PORT = 8790;
const APP = `http://localhost:${PORT}`;
const shots = process.env.SHOTS;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'deep-work-e2e-'));
const key = () => randomBytes(24).toString('base64url');
const keys = { APP_KEY: key(), CLAUDE_KEY: key(), CAPTURE_KEY: key() };
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', X_LOCAL_EXPLORER: 'false', X_LOCAL_OBSERVABILITY: 'false' };
const state = ['--persist-to', path.join(temp, 'state')];
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

execFileSync(npx, ['wrangler', 'd1', 'migrations', 'apply', 'deep-work-tasks', '--local', ...state], { env, stdio: 'pipe' });
const server = spawn(npx, ['wrangler', 'dev', '--port', String(PORT), ...state, ...Object.entries(keys).flatMap(([k, v]) => ['--var', `${k}:${v}`])], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });
const stopServer = () => { try { process.kill(-server.pid, 'SIGTERM'); } catch { /* already gone */ } };
process.on('exit', stopServer);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, timeout = 10_000) {
  const end = Date.now() + timeout;
  let last;
  for (;;) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e.message; }
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
    await sleep(100);
  }
}
let step = '';
const say = (name) => { step = name; console.log(`- ${name}`); };
const errors = [];
const watch = (page, who) => {
  page.on('pageerror', (e) => errors.push(`${who}: ${e.message}`));
  // A signed-out or offline device is expected to see failed requests.
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`${who}: ${m.text()}`));
};

let browser;
let extensionContext;
try {
  await until('the server', () => fetch(`${APP}/api/session`).then((r) => r.ok), 60_000);

  /* ---------- API and sign-in rules ---------- */
  say('API: keys, cookies, origin checks');
  const post = (url, body, headers = {}) => fetch(APP + url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.deepEqual(await (await fetch(`${APP}/api/session`)).json(), { signedIn: false, configured: true, minKey: 16 });
  assert.equal((await post('/api/sync', { cursor: 0, changes: [] })).status, 401);
  assert.equal((await post('/api/login', { key: 'x'.repeat(24) })).status, 401);
  const login = await post('/api/login', { key: keys.APP_KEY });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  const cookie = setCookie.split(';')[0];
  assert.equal((await post('/api/sync', { cursor: 0, changes: [] }, { cookie, origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('/api/sync', { cursor: 0, changes: [] }, { cookie: `${cookie}x` })).status, 401);
  assert.equal((await fetch(`${APP}/api/sync`, { method: 'POST', headers: { cookie, 'content-type': 'text/plain' }, body: '{}' })).status, 415);
  assert.equal((await post('/api/capture', { text: 'x' }, { authorization: `Bearer ${keys.CLAUDE_KEY}` })).status, 401, 'the Claude key cannot capture');
  assert.equal((await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401);
  assert.equal((await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { authorization: `Bearer ${keys.CAPTURE_KEY}` })).status, 401);
  assert.equal((await fetch(`${APP}/.well-known/oauth-protected-resource`)).status, 404);
  const page = await fetch(`${APP}/`);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);

  say('API: clock skew, bad input and large bodies');
  const sync = async (changes, more = {}) => (await post('/api/sync', { cursor: 0, changes, ...more }, { cookie })).json();
  const yearAhead = Date.now() + 365 * 86_400_000;
  const skewed = await sync([{ c: 'labels', id: 'skew', f: { name: 'from-the-future' }, t: { name: yearAhead } }]);
  assert.ok(skewed.canonical[0].t.name <= Date.now(), 'a stamp from the future is brought back to now');
  assert.ok(Math.abs(skewed.now - Date.now()) < 10_000);
  const later = await sync([{ c: 'labels', id: 'skew', f: { name: 'normal-edit' }, t: { name: Date.now() + 5 } }], { now: Date.now() });
  assert.equal(later.changes.find((c) => c.id === 'skew').f.name, 'normal-edit', 'a later edit wins');
  const refused = await sync([{ c: 'tasks', id: 'bad', f: { title: 7 }, t: { title: Date.now() } }, { c: 'labels', id: 'fine', f: { name: 'fine' }, t: { name: Date.now() } }]);
  assert.deepEqual(refused.rejected, [{ index: 0, reason: 'bad field "title"' }]);
  assert.ok(refused.changes.some((c) => c.id === 'fine'), 'the good item beside it is stored');
  await sync([{ c: 'labels', id: 'skew', f: { deleted: true }, t: { deleted: Date.now() } }, { c: 'labels', id: 'fine', f: { deleted: true }, t: { deleted: Date.now() } }]);
  assert.equal((await post('/api/sync', null, { cookie })).status, 400);
  assert.equal((await post('/api/sync', { cursor: 0, changes: [], pad: 'x'.repeat(4_100_000) }, { cookie })).status, 413);
  assert.equal((await post('/mcp/', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).status, 401);

  say('Capture from a share sheet');
  const captured = await (await post('/api/capture', { text: 'Buy a standing desk p2' }, { authorization: `Bearer ${keys.CAPTURE_KEY}` })).json();
  assert.equal(captured.added, 1);

  /* ---------- the Claude connector ---------- */
  say('Claude connector with the official MCP client');
  const mcp = new Client({ name: 'e2e', version: '1' });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${APP}/mcp`), { requestInit: { headers: { authorization: `Bearer ${keys.CLAUDE_KEY}` } } }));
  const { tools } = await mcp.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['add_outline', 'add_tasks', 'complete_task', 'get_overview', 'get_task', 'list_tasks', 'plan_today', 'update_task', 'work_log']);
  const call = async (name, args = {}) => {
    const r = await mcp.callTool({ name, arguments: args });
    assert.ok(!r.isError, `${name}: ${r.content[0].text}`);
    return r.content[0].text;
  };
  assert.match(await call('list_tasks'), /Buy a standing desk/);
  await call('add_tasks', { tasks: [{ title: 'Connector made this', priority: 1, due: 'today', cycles: 2 }] });
  assert.match(await call('get_overview'), /Inbox/);
  const bad = await mcp.callTool({ name: 'update_task', arguments: { id: 'nope', title: 'x' } });
  assert.ok(bad.isError);

  /* ---------- desktop ---------- */
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'dark' });
  const d = await desk.newPage();
  watch(d, 'desktop');
  const shot = async (p, name) => { if (shots) { await sleep(300); await p.screenshot({ path: `${shots}/${name}.png` }); } };
  const synced = (p) => until('sync', () => p.evaluate(async () => {
    const db = await new Promise((ok) => { const r = indexedDB.open('deep-work-tasks'); r.onsuccess = () => ok(r.result); });
    const count = await new Promise((ok) => { const r = db.transaction('outbox').objectStore('outbox').count(); r.onsuccess = () => ok(r.result); });
    db.close();
    return count === 0;
  }));
  const signIn = async (p) => {
    await p.goto(APP);
    await p.getByLabel('App key').fill(keys.APP_KEY);
    await p.getByRole('button', { name: 'Sign in and sync' }).click();
    await p.getByRole('dialog', { name: 'Sign in' }).waitFor({ state: 'detached' });
  };
  const main = d.locator('.main');
  const rowOf = (p, text) => p.locator('.main .row-task', { hasText: text }).first();
  const quickAdd = async (text) => {
    await d.locator('body').click({ position: { x: 1270, y: 790 } });
    await d.keyboard.press('q');
    await d.getByRole('dialog', { name: 'Add task' }).getByLabel('Task name').fill(text);
    await d.keyboard.press('Enter');
    await d.getByRole('dialog', { name: 'Add task' }).waitFor({ state: 'detached' });
  };
  const go = async (hash) => { await d.goto(`${APP}/#${hash}`); await sleep(250); };

  say('Desktop: sign in and receive what the server holds');
  await signIn(d);
  await go('/inbox');
  await rowOf(d, 'Buy a standing desk').waitFor();
  await rowOf(d, 'Connector made this').waitFor();

  say('Projects, sections and Quick Add');
  const newProject = async (name, template) => {
    await d.getByRole('button', { name: 'New project' }).click();
    const form = d.getByRole('dialog', { name: 'New project' });
    await form.getByRole('textbox', { name: 'Project name' }).fill(name);
    if (template) await form.getByRole('combobox').selectOption({ label: (await form.locator('option').allInnerTexts()).find((t) => t.startsWith(template)) });
    await form.getByRole('button', { name: 'Create' }).click();
  };
  await newProject('Research');
  await d.waitForURL(/#\/project\//);
  const projectUrl = d.url().split('#')[1];
  for (const name of ['Ideas', 'Doing']) {
    await d.getByRole('button', { name: 'Add section' }).click();
    await d.getByRole('dialog', { name: 'New section' }).getByRole('textbox').fill(name);
    await d.keyboard.press('Enter');
  }
  await go('/today');
  await d.keyboard.press('q');
  const dialog = d.getByRole('dialog', { name: 'Add task' });
  await dialog.getByLabel('Task name').fill('Read the paper tomorrow p1 #Research /Ideas @ai ~2');
  const understood = await dialog.getByLabel('Recognised').innerText();
  for (const bit of ['Research', 'Ideas', 'P1', '2 cycles', '@ai']) assert.ok(understood.includes(bit), `recognised ${bit}: ${understood}`);
  assert.ok(await dialog.getByLabel('Priority').isDisabled(), 'typed values win over the dropdowns');
  await shot(d, 'desk-quickadd');
  await d.keyboard.press('Enter');
  await go(projectUrl);
  await rowOf(d, 'Read the paper').waitFor();
  assert.match(await rowOf(d, 'Read the paper').innerText(), /@ai/);

  say('Outline: paste an indented list');
  await quickAdd('Parent piece #Research\n  Child one\n  Child two');
  await rowOf(d, 'Parent piece').waitFor();
  assert.match(await rowOf(d, 'Parent piece').innerText(), /0\/2/);

  say('Plan for today, complete and undo');
  await go('/today');
  await d.getByRole('button', { name: 'Pick tasks' }).click();
  const planner = d.getByRole('dialog', { name: 'Plan your day' });
  await planner.getByLabel('Search all open tasks').fill('Read the paper');
  await planner.getByRole('button', { name: /^Pick: Read the paper/ }).click();
  await planner.getByRole('button', { name: 'Done' }).click();
  await rowOf(d, 'Read the paper').waitFor();
  assert.match(await main.innerText(), /2 cycles to go/);
  await rowOf(d, 'Read the paper').getByRole('checkbox').click();
  await until('plan done', async () => /Plan done/.test(await main.innerText()));
  await d.getByRole('button', { name: 'Undo' }).click();
  await until('reopened', async () => /2 cycles to go/.test(await main.innerText()));

  say('Task panel: rename, describe, sub-task, comment');
  await rowOf(d, 'Read the paper').getByText('Read the paper').click();
  const panel = d.getByRole('dialog', { name: 'Task' });
  await panel.getByRole('button', { name: 'Edit description' }).click();
  await panel.getByRole('textbox', { name: 'description' }).fill('Look at **section 4** <img src=x onerror=alert(1)>');
  await panel.getByRole('textbox', { name: 'description' }).press('Control+Enter');
  assert.equal(await panel.locator('.prose-task strong').innerText(), 'section 4');
  assert.equal(await panel.locator('.prose-task img').count(), 0, 'no raw HTML from Markdown');
  await panel.getByRole('button', { name: 'Add sub-task' }).click();
  await panel.getByRole('textbox', { name: 'Add sub-task' }).fill('Take notes');
  await d.keyboard.press('Enter');
  await panel.getByRole('textbox', { name: 'Add a comment' }).fill('Shared by a friend');
  await panel.getByRole('button', { name: 'Comment' }).click();
  await panel.getByText('Shared by a friend').waitFor();
  await shot(d, 'desk-detail');
  await panel.getByRole('button', { name: 'Close' }).click();
  await panel.waitFor({ state: 'detached' });

  say('Keyboard: move, plan, priority, search');
  await go('/inbox');
  await d.keyboard.press('j');
  await d.keyboard.press('1');
  await until('priority set', async () => (await d.locator('.row-task.cursor .check.p1').count()) === 1);
  await d.keyboard.press('Control+k');
  const search = d.getByRole('dialog', { name: 'Search' });
  await search.getByRole('combobox').fill('standing');
  await search.getByRole('option', { name: /standing desk/ }).waitFor();
  await shot(d, 'desk-search');
  await d.keyboard.press('Enter');
  await panel.waitFor();
  await d.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });

  const drag = async (from, to, dy = 0) => {
    const a = await from.boundingBox();
    const b = await to.boundingBox();
    await d.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await d.mouse.down();
    await d.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 4 });
    await d.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + dy, { steps: 16 });
    await sleep(200);
    await d.mouse.up();
    await sleep(300);
  };

  say('Drag to reorder a list');
  await go('/inbox');
  const order = () => d.locator('.main .row-task').allInnerTexts().then((t) => t.map((x) => x.split('\n')[0]));
  const before = await order();
  assert.ok(before.length >= 2);
  await drag(d.locator('.main .row-task').nth(1), d.locator('.main .row-task').nth(0), -4);
  await until('reordered', async () => (await order())[0] === before[1]);

  say('Board: switch view, drag a card to another column, mark a done column');
  await go(projectUrl);
  await d.getByRole('button', { name: 'Project options' }).click();
  await d.getByRole('menuitem', { name: 'Board' }).click();
  const column = (name) => d.locator('.column', { has: d.locator('h3', { hasText: name }) });
  await drag(column('Ideas').locator('.board-card', { hasText: 'Read the paper' }), column('Doing').locator('h3'), 60);
  await until('card moved', async () => (await column('Doing').locator('.board-card', { hasText: 'Read the paper' }).count()) === 1);
  await column('Doing').getByRole('button', { name: 'Options for Doing' }).click();
  await d.getByRole('menuitem', { name: 'Counts as done' }).click();
  await until('completed by column', async () => (await column('Doing').getByRole('checkbox', { checked: true }).count()) === 1);
  await shot(d, 'desk-board');
  await column('Doing').getByRole('button', { name: 'Options for Doing' }).click();
  await d.getByRole('menuitem', { name: 'Counts as done' }).click();

  say('Research template, filters, someday, log, settings');
  await newProject('Topic study', 'Research');
  await until('template sections', async () => (await main.locator('h3').count()) >= 3);
  await shot(d, 'desk-template');
  await go('/filters');
  await shot(d, 'desk-filters');
  await go('/upcoming');
  await shot(d, 'desk-upcoming');
  await go('/log');
  await until('log', async () => /This week|focused/i.test(await main.innerText()));
  await shot(d, 'desk-log');
  await go('/someday');
  await shot(d, 'desk-someday');
  await go('/settings');
  await until('signed in', async () => /Claude/.test(await main.innerText()));
  await shot(d, 'desk-settings');
  await go('/today');
  await shot(d, 'desk-today');
  await d.keyboard.press('?');
  await d.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor();
  await d.keyboard.press('Escape');
  await d.evaluate(() => localStorage.setItem('dwt.theme', 'light'));
  await d.reload();
  await sleep(400);
  await shot(d, 'desk-today-light');
  await synced(d);

  say('What the browser changed reaches Claude');
  assert.match(await call('list_tasks', { filter: 'search: Read the paper' }), /Research/);
  assert.match(await call('work_log'), /\w/);

  /* ---------- phone, sync and offline ---------- */
  say('Phone: sign in, tab bar, add, drawer');
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme: 'dark' });
  const p = await phone.newPage();
  watch(p, 'phone');
  await signIn(p);
  await rowOf(p, 'Read the paper').waitFor();
  await p.getByRole('navigation', { name: 'Tabs' }).getByRole('button', { name: 'Add task' }).click();
  await p.getByRole('dialog', { name: 'Add task' }).getByLabel('Task name').fill('Added on the phone');
  await p.getByRole('dialog', { name: 'Add task' }).getByRole('button', { name: 'Add task' }).click();
  await rowOf(p, 'Added on the phone').waitFor();
  await shot(p, 'phone-today');
  await p.getByRole('button', { name: 'Browse' }).click();
  await p.getByRole('dialog').getByText('Research').first().waitFor();
  await shot(p, 'phone-drawer');
  await p.keyboard.press('Escape');
  for (const view of ['inbox', 'upcoming', 'log', 'settings']) {
    await p.goto(`${APP}/#/${view}`);
    await sleep(300);
    await shot(p, `phone-${view}`);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${view} does not scroll sideways`);
  }
  await p.goto(`${APP}/#${projectUrl}`);
  await sleep(300);
  await shot(p, 'phone-board');
  await synced(p);
  await d.evaluate(() => window.dispatchEvent(new Event('focus')));
  await go('/today');
  await rowOf(d, 'Added on the phone').waitFor();

  say('Offline: open the app, edit on both devices, merge');
  await p.goto(`${APP}/#/today`);
  await p.evaluate(() => navigator.serviceWorker.ready);
  await until('service worker in control', () => p.evaluate(() => Boolean(navigator.serviceWorker.controller)));
  await phone.setOffline(true);
  await p.reload();
  await rowOf(p, 'Added on the phone').waitFor();
  await rowOf(p, 'Added on the phone').getByRole('checkbox').click();
  await go('/today');
  await rowOf(d, 'Added on the phone').getByText('Added on the phone').click();
  await panel.getByRole('button', { name: 'Edit task name' }).click();
  await panel.getByRole('textbox', { name: 'task name' }).fill('Renamed on the desktop');
  await panel.getByRole('textbox', { name: 'task name' }).press('Enter');
  await d.keyboard.press('Escape');
  await synced(d);
  await phone.setOffline(false);
  await p.evaluate(() => window.dispatchEvent(new Event('online')));
  await synced(p);
  await p.evaluate(() => window.dispatchEvent(new Event('focus')));
  const merged = async () => (await call('list_tasks', { filter: 'search: Renamed on the desktop', include_completed: true }));
  await until('both edits on the server', async () => /"completed"/.test(await merged()));
  await d.evaluate(() => window.dispatchEvent(new Event('focus')));
  await until('desktop sees the completion', async () => !(await main.innerText()).includes('Renamed on the desktop') || (await rowOf(d, 'Renamed on the desktop').getByRole('checkbox', { checked: true }).count()) === 1);

  say('Capture from the address bar');
  await d.goto(`${APP}/#/capture?${new URLSearchParams({ title: 'A saved article', url: 'https://example.com/post' })}`);
  await go('/inbox');
  await rowOf(d, 'A saved article').waitFor();

  /* ---------- with Deep Cycle ---------- */
  const extension = path.resolve(process.env.DEEP_CYCLE
    ?? ['../deep_work/deep-cycle', '../deep_work_timer/deep-cycle'].find((p) => fs.existsSync(p))
    ?? '../deep_work/deep-cycle');
  if (!fs.existsSync(path.join(extension, 'bridge-content.js'))) {
    console.log('- Deep Cycle 3 not found, extension checks skipped');
  } else {
    say('Deep Cycle: connect, focus from a task, log it, tick it off, right-click capture');
    extensionContext = await chromium.launchPersistentContext(path.join(temp, 'profile'), {
      executablePath: process.env.CHROMIUM, headless: false, viewport: { width: 1280, height: 800 },
      args: ['--headless=new', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    const worker = extensionContext.serviceWorkers()[0] ?? await extensionContext.waitForEvent('serviceworker');
    const base = `chrome-extension://${new URL(worker.url()).host}`;
    worker.on('console', (m) => m.type() === 'error' && errors.push(`worker: ${m.text()}`));
    const x = await extensionContext.newPage();
    watch(x, 'extension app');
    // The app tab is already open when the address is saved: it must connect without a reload.
    await signIn(x);
    await rowOf(x, 'Connector made this').waitFor();
    const settings = await extensionContext.newPage();
    watch(settings, 'extension settings');
    await settings.goto(`${base}/dashboard.html#settings`);
    await settings.locator('#appUrl').fill(APP);
    await settings.getByRole('button', { name: 'Save address' }).click();
    await x.bringToFront();
    await x.goto(`${APP}/#/settings`);
    await until('connected', async () => /Connected\. Focus buttons/.test(await x.locator('.main').innerText()));
    await x.goto(`${APP}/#/today`);
    await rowOf(x, 'Connector made this').getByRole('button', { name: 'Focus', exact: true }).click();
    const get = (k) => worker.evaluate(async (k) => (await chrome.storage.local.get(k))[k], k);
    await until('cycle started', async () => (await get('state'))?.phase === 'focus');
    assert.equal((await get('state')).plan.total, 2, 'one cycle per square of the estimate');
    await rowOf(x, 'Connector made this').getByRole('button', { name: 'Focusing' }).waitFor();
    await shot(x, 'ext-app-focusing');
    await worker.evaluate(async () => {
      const { state } = await chrome.storage.local.get('state');
      await chrome.storage.local.set({ state: { ...state, endsAt: Date.now() + 10 * 60_000 } });
    });
    const popup = await extensionContext.newPage();
    watch(popup, 'popup');
    await popup.setViewportSize({ width: 360, height: 600 });
    await popup.goto(`${base}/popup.html`);
    await popup.locator('#finish').click();
    await popup.locator('#task-done').check();
    await popup.locator('#note').fill('Read and summarised');
    await popup.getByRole('button', { name: 'Save note' }).click();
    await x.bringToFront();
    await until('task ticked', async () => (await rowOf(x, 'Connector made this').getByRole('checkbox', { checked: true }).count()) === 1);
    await x.goto(`${APP}/#/log`);
    await until('session in the log', async () => /Read and summarised/.test(await x.locator('.main').innerText()));
    await shot(x, 'ext-app-log');
    await until('nothing left to send', async () => (await get('sessions')).every((s) => s.appRev === s.rev));
    await synced(x);
    assert.match(await call('work_log'), /Read and summarised/);
    await popup.locator('#new-task').click();

    const rightClick = () => worker.evaluate(() => chrome.contextMenus.onClicked.dispatch(
      { menuItemId: 'deep-work-inbox', pageUrl: 'https://example.com/a', selectionText: 'Saved with a right click' }, { title: 'Page' }));
    await rightClick();
    await x.goto(`${APP}/#/inbox`);
    await rowOf(x, 'Saved with a right click').waitFor();
    await until('queue emptied', async () => (await get('captures'))?.length === 0);
    await x.close();
    await settings.close();
    const small = extensionContext.waitForEvent('page');
    await rightClick();
    const win = await small;
    watch(win, 'capture window');
    await until('capture collected by the small window', async () => (await get('captures'))?.length === 0, 20_000);
    await until('window closed', () => win.isClosed());
  }

  say('Review fixes: Escape, focus, section order, cycles, time zone');
  await go('/inbox');
  await rowOf(d, 'standing desk').getByText('standing desk').click();
  const title = () => panel.getByRole('button', { name: 'Edit task name' }).innerText();
  for (const [field, box] of [['Edit task name', 'task name'], ['Edit description', 'description']]) {
    const was = await panel.getByRole('button', { name: field }).innerText();
    await panel.getByRole('button', { name: field }).click();
    await panel.getByRole('textbox', { name: box }).fill('thrown away');
    await d.keyboard.press('Escape');
    assert.equal(await panel.getByRole('button', { name: field }).innerText(), was, `Escape cancels the ${box}`);
  }
  assert.match(await title(), /standing desk/);
  await panel.getByRole('textbox', { name: 'Add a comment' }).fill('to edit');
  await panel.getByRole('button', { name: 'Comment' }).click();
  await panel.getByRole('button', { name: 'Edit comment' }).click();
  await panel.getByRole('textbox', { name: 'comment', exact: true }).fill('thrown away');
  await d.keyboard.press('Escape');
  await panel.getByText('to edit').waitFor();
  assert.equal(await panel.getByText('thrown away').count(), 0);
  for (const name of [/^Date:/, /^Deadline:/, /^Priority:/, /^Labels:/]) await panel.getByRole('button', { name }).waitFor();
  const inside = (selector) => d.evaluate((s) => Boolean([...document.querySelectorAll(s)].at(-1)?.contains(document.activeElement)), selector);
  for (let i = 0; i < 30; i++) {
    await d.keyboard.press(i % 7 === 6 ? 'Shift+Tab' : 'Tab');
    assert.ok(await inside('[role=dialog]'), `Tab ${i} stays in the dialog`);
  }
  await panel.getByRole('button', { name: /^Priority:/ }).click();
  for (let i = 0; i < 8; i++) {
    await d.keyboard.press('Tab');
    assert.ok(await inside('.menu'), 'Tab stays in the menu');
  }
  await d.keyboard.press('Escape');
  assert.match(await d.evaluate(() => document.activeElement.getAttribute('aria-label')), /^Priority:/, 'focus returns to what opened the menu');
  await d.keyboard.press('Escape');
  await panel.waitFor({ state: 'detached' });

  await go(projectUrl);
  await d.getByRole('button', { name: 'Project options' }).click();
  await d.getByRole('menuitem', { name: 'List' }).click();
  const headings = () => main.locator('h3').allInnerTexts().then((t) => t.map((x) => x.split('\n')[0].trim()).filter((x) => /^(Ideas|Doing)/.test(x)).map((x) => x.split(' ')[0]));
  assert.deepEqual(await headings(), ['Ideas', 'Doing']);
  await drag(main.locator('h3', { hasText: 'Doing' }), main.locator('h3', { hasText: 'Ideas' }), -4);
  await until('sections swapped', async () => (await headings())[0] === 'Doing');
  await synced(d);
  await d.reload();
  await until('order kept', async () => (await headings())[0] === 'Doing');

  await go('/today');
  await d.getByRole('button', { name: /Pick tasks|Plan the day|Plan/ }).first().click();
  const cycles = d.getByRole('dialog', { name: 'Plan your day' }).locator('select').first();
  assert.equal(await cycles.locator('option').count(), 21, '0 to 20 cycles');
  await d.keyboard.press('Escape');
  await go('/settings');
  await main.getByLabel('Time zone').waitFor();

  say('Review fixes: a device whose clock is two days slow');
  const slow = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await slow.addInitScript(() => { const real = Date.now.bind(Date); Date.now = () => real() - 2 * 86_400_000; });
  const sl = await slow.newPage();
  watch(sl, 'slow clock');
  await signIn(sl);
  await sl.goto(`${APP}/#/inbox`);
  await rowOf(sl, 'standing desk').getByText('standing desk').click();
  const slowPanel = sl.getByRole('dialog', { name: 'Task' });
  await slowPanel.getByRole('button', { name: 'Edit task name' }).click();
  await slowPanel.getByRole('textbox', { name: 'task name' }).fill('Renamed by the slow device');
  await slowPanel.getByRole('textbox', { name: 'task name' }).press('Enter');
  await synced(sl);
  await until('the slow device wins', async () => /Renamed by the slow device/.test(await call('list_tasks', { filter: 'search: slow device' })));
  await slow.close();

  say('Sign out');
  await go('/settings');
  await d.getByRole('button', { name: 'Sign out' }).click();
  await until('signed out', async () => (await d.evaluate(() => fetch('/api/session').then((r) => r.json()))).signedIn === false);

  say('Wrong keys are rate limited');
  let status = 0;
  for (let i = 0; i < 12; i++) status = (await post('/api/login', { key: `wrong-${i}`.padEnd(24, '.') })).status;
  assert.equal(status, 429);

  assert.deepEqual(errors, []);
  console.log('ALL PASSED');
} catch (e) {
  console.error(`\nFailed during: ${step}`);
  console.error(e);
  if (shots) {
    const open = [...(browser?.contexts() ?? []), ...(extensionContext ? [extensionContext] : [])].flatMap((c) => c.pages());
    for (const [i, x] of open.entries()) await x.screenshot({ path: `${shots}/failure-${i}.png` }).catch(() => {});
  }
  if (errors.length) console.error('Page errors:', errors);
  console.error(serverLog.split('\n').filter((l) => /error/i.test(l)).slice(-10).join('\n'));
  process.exitCode = 1;
} finally {
  await extensionContext?.close();
  await browser?.close();
  stopServer();
  await sleep(500);
  fs.rmSync(temp, { recursive: true, force: true });
}
