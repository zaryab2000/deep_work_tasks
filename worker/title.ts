/** Reads the title of a page or post, so a pasted link becomes a readable task. */

const PRIVATE_NAME = /\.(local|localhost|internal|lan|home|test|invalid|arpa|onion)$/;

/** Only ordinary public web addresses: no IP addresses, no local names, no odd ports. */
export function publicUrl(input: string): URL | null {
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/\.+$/, '').toLowerCase();
  if (!host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host) || PRIVATE_NAME.test(host)) return null;
  return url;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', middot: '·' };

export const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
  if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole;
  const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
});

export const tidy = (s: string, max = 160) => {
  const clean = s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};

export function titleFromHtml(html: string): string {
  const meta = /<meta[^>]+(?:property|name)=["'](?:og:title|twitter:title)["'][^>]*>/i.exec(html)?.[0];
  const content = meta && /content=(?:"([^"]*)"|'([^']*)')/i.exec(meta);
  const title = (content && (content[1] ?? content[2])) || /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '';
  return tidy(decode(title));
}

/** "Name: first words of the post" from X's public embed endpoint. */
export function titleFromPost(data: { author_name?: unknown; html?: unknown }): string {
  if (typeof data.html !== 'string') return '';
  const body = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(data.html)?.[1] ?? '';
  const text = decode(body.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')).replace(/(?:https?:\/\/|pic\.twitter\.com\/)\S+/g, '');
  const author = typeof data.author_name === 'string' ? data.author_name : '';
  return tidy([author, tidy(text, 110)].filter(Boolean).join(': '));
}

async function readSome(res: Response, limit: number) {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  while (text.length < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (/<\/title>/i.test(text) && /<\/head>/i.test(text)) break;
  }
  reader.cancel().catch(() => {});
  return text;
}

async function get(url: URL, accept: string): Promise<Response | null> {
  const signal = AbortSignal.timeout(6000);
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(url.href, { redirect: 'manual', signal, headers: { accept, 'user-agent': 'Mozilla/5.0 (compatible; DeepWorkTasks/1.0)' } });
    if (res.status < 300 || res.status > 399) return res.ok ? res : null;
    const next = publicUrl(new URL(res.headers.get('location') ?? '', url).href);
    if (!next) return null;
    url = next;
  }
  return null;
}

export async function pageTitle(input: string): Promise<string> {
  const url = publicUrl(input);
  if (!url) return '';
  try {
    const host = url.hostname.replace(/^(www|mobile)\./, '');
    if ((host === 'x.com' || host === 'twitter.com') && /\/status\/\d+/.test(url.pathname)) {
      const embed = new URL('https://publish.x.com/oembed');
      embed.searchParams.set('url', `https://twitter.com${url.pathname}`);
      embed.searchParams.set('omit_script', '1');
      const res = await get(embed, 'application/json');
      return res ? titleFromPost(await res.json()) : '';
    }
    const res = await get(url, 'text/html');
    if (!res?.headers.get('content-type')?.includes('html')) return '';
    return titleFromHtml(await readSome(res, 300_000));
  } catch {
    return '';
  }
}
