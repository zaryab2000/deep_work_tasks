import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextOccurrence } from '../../shared/dates';
import type { Change } from '../../shared/types';
import { badField } from '../../shared/validate';
import { rejection } from '../../worker/data';
import { readJson } from '../../worker/env';
import { isPublicIp, pageTitle } from '../../worker/title';

const ctx = { today: '2026-12-27' };
const change = (title: string, at: number, id = 'x'): Change => ({ c: 'tasks', id, f: { title }, t: { title: at } });

describe('bad data', () => {
  it('is refused with a reason', () => {
    expect(rejection(change('ok', 1))).toBeNull();
    expect(rejection({ ...change('ok', 1), f: { title: 5 } })).toBe('bad field "title"');
    expect(rejection({ ...change('ok', 1), t: { title: Infinity } })).toBe('bad field "title"');
    expect(rejection({ ...change('ok', 1), id: '' })).toBe('unreadable');
    expect(rejection(change('x'.repeat(1_000_001), 1))).toBe('too large');
  });
  it('is checked field by field', () => {
    expect(badField('tasks', 'recurrence', { every: 0, unit: 'day' })).toBe(true);
    expect(badField('tasks', 'labels', [1])).toBe(true);
    expect(badField('tasks', 'due', null)).toBe(false);
    expect(badField('tasks', 'somethingNew', 1)).toBe(false);
  });
  it('cannot make a repeating date loop forever', () => {
    expect(nextOccurrence('2026-12-01', { every: -1, unit: 'day' }, ctx.today)).toBe('2026-12-28');
  });
});

describe('the server', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('stops reading a body at the limit, without trusting its headers', async () => {
    let pulled = 0;
    const body = new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(1000)); } });
    const request = new Request('https://x.test/', { method: 'POST', body, duplex: 'half' } as RequestInit);
    await expect(readJson(request, 5000)).rejects.toMatchObject({ status: 413 });
    expect(pulled).toBeLessThan(10);
  });

  it('knows which addresses are public', () => {
    for (const ip of ['93.184.216.34', '1.1.1.1', '2606:4700::1111', '2a00:1450:4009::200e']) expect(isPublicIp(ip), ip).toBe(true);
    for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.20.0.1', '192.168.0.1', '100.64.0.1', '224.0.0.1', '255.255.255.255', '0.0.0.0',
      '::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2001:db8::1', '2002:a00:1::', 'garbage']) expect(isPublicIp(ip), ip).toBe(false);
  });

  it('does not fetch a public name that points somewhere private, on any hop', async () => {
    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      fetched.push(url);
      return url.includes('start') ? new Response(null, { status: 302, headers: { location: 'https://inside.example.com/' } })
        : new Response('<head><title>Secret</title></head>', { headers: { 'content-type': 'text/html' } });
    });
    const resolve = async (host: string) => (host === 'start.example.com' ? ['93.184.216.34'] : ['10.0.0.5']);
    expect(await pageTitle('https://inside.example.com/', resolve)).toBe('');
    expect(await pageTitle('https://start.example.com/', resolve)).toBe('');
    expect(fetched).toEqual(['https://start.example.com/']);
    expect(await pageTitle('https://start.example.com/', async () => { throw new Error('no DNS'); })).toBe('');
  });
});
