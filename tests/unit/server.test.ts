import { describe, expect, it } from 'vitest';
import { projectDrop, type Row } from '../../src/lib/drop';
import { decode, publicUrl, tidy, titleFromHtml, titleFromPost } from '../../worker/title';

describe('link titles', () => {
  it('only fetches ordinary public addresses', () => {
    for (const bad of ['file:///etc/passwd', 'ftp://example.com', 'http://localhost/x', 'http://127.0.0.1', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/',
      'http://192.168.1.1/admin', 'http://169.254.169.254/latest', 'http://router.local', 'http://db.internal', 'http://localhost./', 'http://user:pw@example.com', 'http://example.com:8080', 'javascript:alert(1)', 'nonsense']) {
      expect(publicUrl(bad), bad).toBeNull();
    }
    expect(publicUrl('https://example.com/a?b=1')?.hostname).toBe('example.com');
  });
  it('reads and cleans titles', () => {
    expect(titleFromHtml('<head><title>Fallback</title><meta property="og:title" content="Agents &amp; money [draft]"></head>')).toBe('Agents & money draft');
    expect(titleFromHtml('<title>\n  It&#39;s here\n</title>')).toBe("It's here");
    expect(titleFromPost({ author_name: 'Ada', html: '<blockquote><p lang="en">Pay per call<br>is here <a href="x">https://t.co/abc</a></p>&mdash; Ada</blockquote>' })).toBe('Ada: Pay per call is here');
    expect(tidy('a‮b\u0000c')).toBe('a b c');
    expect(tidy('x'.repeat(300)).length).toBe(160);
    expect(decode('&#x110000; &bogus;')).toBe('&#x110000; &bogus;');
  });
});

describe('dragging in a list', () => {
  const rows: Row[] = [
    { id: 'a', depth: 0, sectionId: null, parentId: null, order: 1 },
    { id: 'b', depth: 0, sectionId: null, parentId: null, order: 2 },
    { id: 'c', depth: 0, sectionId: null, parentId: null, order: 3 },
  ];
  it('reorders', () => {
    const to = projectDrop(rows, 'c', 'b', 0)!;
    expect(to).toMatchObject({ parentId: null, depth: 0 });
    expect(to.order).toBeGreaterThan(1);
    expect(to.order).toBeLessThan(2);
  });
  it('nests when dragged to the right', () => {
    expect(projectDrop(rows, 'b', 'b', 40)).toMatchObject({ parentId: 'a', depth: 1 });
    expect(projectDrop(rows, 'a', 'a', 40)).toMatchObject({ parentId: null, depth: 0 });
  });
});
