/** Runs the whole app on this computer: builds it, prepares the database, starts the server. */
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

const args = process.argv.slice(2);
const lan = args.includes('--lan');
const port = process.env.PORT ?? '8787';
// Wrangler's data explorer and request tracing stay off: --lan opens this port to your Wi-Fi.
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', X_LOCAL_EXPLORER: 'false', X_LOCAL_OBSERVABILITY: 'false' };
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const run = (...cmd) => execFileSync(npx, cmd, { stdio: 'inherit', env, shell: process.platform === 'win32' });

if (!existsSync('.dev.vars')) {
  const key = () => randomBytes(24).toString('base64url');
  writeFileSync('.dev.vars', `APP_KEY=${key()}\nCLAUDE_KEY=${key()}\nCAPTURE_KEY=${key()}\n`, { mode: 0o600 });
  console.log('Made new local keys in .dev.vars (git ignores this file).');
}
const appKey = /^APP_KEY=(.*)$/m.exec(readFileSync('.dev.vars', 'utf8'))?.[1];

if (!args.includes('--no-build')) run('vite', 'build');
run('wrangler', 'd1', 'migrations', 'apply', 'deep-work-tasks', '--local');

console.log(`\n  Deep Work Tasks   http://localhost:${port}`);
if (lan) {
  for (const list of Object.values(networkInterfaces())) {
    for (const n of list ?? []) if (n.family === 'IPv4' && !n.internal) console.log(`  On your Wi-Fi     http://${n.address}:${port}`);
  }
}
console.log(`  Your app key      ${appKey}\n`);

const server = spawn(npx, ['wrangler', 'dev', '--port', port, '--ip', lan ? '0.0.0.0' : '127.0.0.1'], { stdio: 'inherit', env, shell: process.platform === 'win32' });
server.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));
