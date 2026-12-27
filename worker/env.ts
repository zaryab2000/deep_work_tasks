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

export async function readJson(request: Request, limit = 4_000_000): Promise<unknown> {
  if (Number(request.headers.get('content-length') ?? 0) > limit) throw new HttpError(413, 'Request is too large.');
  const text = await request.text();
  if (text.length > limit) throw new HttpError(413, 'Request is too large.');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'Body must be JSON.');
  }
}
