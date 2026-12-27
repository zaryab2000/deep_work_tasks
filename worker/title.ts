/** Reads the title of a page or post, so a pasted link becomes a readable task. */

const PRIVATE_NAME = /\.(local|localhost|localdomain|internal|lan|home|test|invalid|arpa|onion)$/;

/** Only ordinary public web addresses: no IP addresses, no local names, no odd ports. */
export function publicUrl(input: string): URL | null {
  let url: URL;
  try { url = new URL(input); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return null;
  const host = url.hostname.replace(/\.+$/, '').toLowerCase();
  if (!host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host) || PRIVATE_NAME.test(host)) return null;
  return url;
}

/** IPv4 ranges that never belong to a public web server: [first address, prefix length]. */
const RESERVED_V4: [string, number][] = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
];

const v4Number = (ip: string): number | null => {
  const parts = ip.split('.');
  if (parts.length !== 4 || parts.some((x) => !/^\d{1,3}$/.test(x) || +x > 255)) return null;
  return parts.reduce((n, x) => n * 256 + +x, 0);
};

/** True only for an address on the public internet. Anything unrecognised is refused. */
export function isPublicIp(ip: string): boolean {
  if (!ip.includes(':')) {
    const n = v4Number(ip);
    return n !== null && !RESERVED_V4.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(v4Number(base)! / 2 ** (32 - bits)));
  }
  // IPv6: only global unicast (2000::/3), less the documentation and tunnelling blocks.
  const [first, second = ''] = ip.toLowerCase().split(':');
  const a = parseInt(first, 16);
  const b = second === '' ? 0 : parseInt(second, 16);
  if (!(a >= 0x2000 && a <= 0x3fff)) return false;
  if (a === 0x2002) return false; // 6to4 carries an IPv4 address inside it
  if (a === 0x2001 && (b === 0 || b === 0x0db8)) return false; // Teredo, documentation
  return !(a === 0x3fff && b <= 0x0fff);
}

export type Resolve = (host: string, signal: AbortSignal) => Promise<string[]>;

/** Every address a name points to, asked over HTTPS. */
const resolveDns: Resolve = async (host, signal) => {
  const answers = await Promise.all([['A', 1], ['AAAA', 28]].map(async ([type, code]) => {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, { signal, headers: { accept: 'application/dns-json' } });
    if (!res.ok) throw new Error('DNS lookup failed');
    const body = (await res.json()) as { Answer?: { type: number; data: string }[] };
    return (body.Answer ?? []).filter((x) => x.type === code).map((x) => x.data);
  }));
  return answers.flat();
};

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

async function get(url: URL, accept: string, resolve: Resolve): Promise<Response | null> {
  const signal = AbortSignal.timeout(6000);
  for (let hop = 0; hop < 5; hop++) {
    // A public-looking name can point anywhere, so every hop is looked up first.
    const addresses = await resolve(url.hostname.replace(/\.+$/, ''), signal);
    if (!addresses.length || !addresses.every(isPublicIp)) return null;
    const res = await fetch(url.href, { redirect: 'manual', signal, headers: { accept, 'user-agent': 'Mozilla/5.0 (compatible; DeepWorkTasks/1.0)' } });
    if (res.status < 300 || res.status > 399) return res.ok ? res : null;
    const next = publicUrl(new URL(res.headers.get('location') ?? '', url).href);
    if (!next) return null;
    url = next;
  }
  return null;
}

export async function pageTitle(input: string, resolve: Resolve = resolveDns): Promise<string> {
  const url = publicUrl(input);
  if (!url) return '';
  try {
    const host = url.hostname.replace(/^(www|mobile)\./, '');
    if ((host === 'x.com' || host === 'twitter.com') && /\/status\/\d+/.test(url.pathname)) {
      const embed = new URL('https://publish.x.com/oembed');
      embed.searchParams.set('url', `https://twitter.com${url.pathname}`);
      embed.searchParams.set('omit_script', '1');
      const res = await get(embed, 'application/json', resolve);
      return res ? titleFromPost(await res.json()) : '';
    }
    const res = await get(url, 'text/html', resolve);
    if (!res?.headers.get('content-type')?.includes('html')) return '';
    return titleFromHtml(await readSome(res, 300_000));
  } catch {
    return '';
  }
}
