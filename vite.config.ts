import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Writes sw.js with the exact files of this build, so the app opens offline. */
function serviceWorker(): Plugin {
  return {
    name: 'deep-work-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const publicFiles = (dir: string, prefix = ''): string[] =>
        readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
          e.isDirectory() ? publicFiles(`${dir}/${e.name}`, `${prefix}${e.name}/`) : [`${prefix}${e.name}`]);
      const files = [...Object.keys(bundle), ...publicFiles('public').filter((f) => !f.startsWith('_') && !f.endsWith('.txt'))]
        .filter((f) => f !== 'index.html' && !f.endsWith('.map'));
      const paths = ['/', ...files.map((f) => `/${f}`)].sort();
      const version = createHash('sha256').update(paths.join('|') + readFileSync('index.html', 'utf8') + Object.values(bundle).map((b) => ('code' in b ? b.code : String(b.source))).join('')).digest('hex').slice(0, 10);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `const CACHE='dwt-${version}';const FILES=${JSON.stringify(paths)};
self.addEventListener('install',(e)=>e.waitUntil(caches.open(CACHE).then((c)=>c.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',(e)=>e.waitUntil(caches.keys().then((k)=>Promise.all(k.filter((n)=>n.startsWith('dwt-')&&n!==CACHE).map((n)=>caches.delete(n)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',(e)=>{const u=new URL(e.request.url);
if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api')||u.pathname.startsWith('/mcp'))return;
if(e.request.mode==='navigate'){e.respondWith(fetch(e.request).catch(()=>caches.match('/')));return;}
e.respondWith(caches.match(e.request).then((hit)=>hit||fetch(e.request)));});
`,
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), serviceWorker()],
  server: { proxy: { '/api': 'http://127.0.0.1:8787', '/mcp': 'http://127.0.0.1:8787' } },
  build: { target: 'es2022', chunkSizeWarningLimit: 700 },
});
