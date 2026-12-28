import { vi } from 'vitest';

export interface Req {
  method: string;
  path: string;
  url: string;
  headers: Record<string, string>;
  body: any;
  signal?: AbortSignal;
}

export const json = (status: number, body?: unknown) =>
  new Response(body === undefined || status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

/** fetch mock that records requests and routes them through `handler`. */
export function mockFetch(handler: (r: Req) => Response | Promise<Response>) {
  const calls: Req[] = [];
  const fetch = vi.fn(async (input: any, init: any = {}) => {
    const url = String(input);
    const u = new URL(url);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(init.headers || {})) headers[k.toLowerCase()] = String(v);
    const r: Req = {
      method: init.method || 'GET',
      path: u.pathname + u.search,
      url,
      headers,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
      signal: init.signal,
    };
    calls.push(r);
    return handler(r);
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

/** An SSE response that emits `chunks`, then either closes or stays open until aborted. */
export function sse(chunks: string[], opts: { keepOpen?: boolean; signal?: AbortSignal } = {}) {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(ctrl) {
      for (const c of chunks) ctrl.enqueue(enc.encode(c));
      if (!opts.keepOpen) ctrl.close();
      opts.signal?.addEventListener('abort', () => {
        try {
          ctrl.error(new DOMException('aborted', 'AbortError'));
        } catch {
          /* closed */
        }
      });
    },
  });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

export const APP_KEY = 'pk_live_' + '0123456789abcdef0123456789abcdef';

export const sessionBody = (n: number, extra: Record<string, unknown> = {}) => ({
  token: 'vt_token' + n,
  expires_in: 2592000,
  contact: { id: 'ct_1', name: '', email: '', verified: false },
  app: { name: 'Toko', settings: {}, identity_required: false },
  ...extra,
});

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

export async function until(cond: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout waiting for condition');
    await tick(5);
  }
}
