export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Signs you in on your own devices. */
  APP_KEY?: string;
  /** Lets Claude reach /mcp. */
  CLAUDE_KEY?: string;
  /** Lets a shortcut add to the Inbox and do nothing else. */
  CAPTURE_KEY?: string;
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Reads a body, giving up as soon as it passes the limit, whatever its headers claim. */
async function readText(request: Request, limit: number) {
  const tooLarge = new HttpError(413, 'Request is too large.');
  if (Number(request.headers.get('content-length') ?? 0) > limit) throw tooLarge;
  const reader = request.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      reader.cancel().catch(() => {});
      throw tooLarge;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** `limit` is in bytes. */
export async function readJson(request: Request, limit = 4_000_000): Promise<unknown> {
  const text = await readText(request, limit);
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Body must be JSON.');
  }
}
