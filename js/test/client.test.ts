import { describe, expect, it } from 'vitest';
import { createClient, LamunError, memoryStorage, type StreamEvent } from '../src';
import { APP_KEY, json, mockFetch, sessionBody, sse, until, type Req } from './helpers';

const BASE = 'https://crm.test';
const K = (n: string) => `lamun_crm:${APP_KEY}:${n}`;

/** A tiny fake backend: sessions, tokens, conversations. */
function backend(over: (r: Req) => Response | undefined | Promise<Response | undefined> = () => undefined) {
  let n = 0;
  const live = new Set<string>();
  const sessions: any[] = [];
  const m = mockFetch(async (r) => {
    const o = await over(r);
    if (o) return o;
    if (r.method === 'POST' && r.path === '/v1/widget/session') {
      sessions.push(r.body);
      const b = sessionBody(++n, r.body.user ? {} : { anon_id: r.body.anon_id });
      live.add(b.token);
      return json(201, b);
    }
    const tok = (r.headers.authorization || '').replace('Bearer ', '');
    if (!tok) return json(401, { error: 'session_required', message: '' });
    if (!live.has(tok)) return json(401, { error: 'session_expired', message: '' });
    if (r.path === '/v1/widget/session') return json(200, { contact: { id: 'ct_1', name: 'x', email: '', verified: false }, app: sessionBody(0).app });
    if (r.path === '/v1/widget/conversations' && r.method === 'GET') return json(200, { conversations: [] });
    if (r.path.startsWith('/v1/widget/conversations/cv_1/messages') && r.method === 'GET') return json(200, { messages: [] });
    if (r.path === '/v1/widget/conversations/cv_1/messages') return json(201, { message: { id: 'm1', client_id: r.body.client_id, body: r.body.body } });
    if (r.path === '/v1/widget/events') return json(202);
    if (r.path === '/v1/widget/conversations/cv_1/read') return json(204);
    return json(404, { error: 'not_found', message: 'resource not found' });
  });
  return { ...m, live, sessions };
}

describe('createClient: session handling', () => {
  it('creates one session lazily for concurrent calls and persists anon_id + token under the app key', async () => {
    const b = backend();
    const storage = memoryStorage();
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE + '/', storage, fetch: b.fetch });
    expect(b.calls).toHaveLength(0);
    await Promise.all([c.conversations(), c.conversations(), c.track('page.view')]);
    expect(b.sessions).toHaveLength(1);
    expect(b.sessions[0].app_key).toBe(APP_KEY);
    expect(b.sessions[0].anon_id).toMatch(/^[A-Za-z0-9_-]{22,64}$/);
    expect(b.sessions[0].user).toBeUndefined();
    expect(storage.getItem(K('anon_id'))).toBe(b.sessions[0].anon_id);
    expect(storage.getItem(K('token'))).toBe('vt_token1');
    expect(b.calls.filter((r) => r.path !== '/v1/widget/session').every((r) => r.headers.authorization === 'Bearer vt_token1')).toBe(true);
    expect(b.calls[1].url.startsWith(BASE + '/v1/')).toBe(true);

    // A second client (page reload) reuses the stored token without a new session.
    const c2 = createClient({ appKey: APP_KEY, baseUrl: BASE, storage, fetch: b.fetch });
    await c2.conversations();
    expect(b.sessions).toHaveLength(1);
  });

  it('on 401 session_expired re-creates the session once with the same anon_id and retries', async () => {
    const b = backend();
    const storage = memoryStorage();
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage, fetch: b.fetch });
    await c.conversations();
    const anon = b.sessions[0].anon_id;
    b.live.clear(); // server-side expiry
    await c.markRead('cv_1');
    expect(b.sessions).toHaveLength(2);
    expect(b.sessions[1].anon_id).toBe(anon);
    const reads = b.calls.filter((r) => r.path.endsWith('/read'));
    expect(reads.map((r) => r.headers.authorization)).toEqual(['Bearer vt_token1', 'Bearer vt_token2']);
    expect(storage.getItem(K('token'))).toBe('vt_token2');
  });

  it('retries only once: a second 401 surfaces as LamunError', async () => {
    const b = backend((r) => (r.path === '/v1/widget/conversations' ? json(401, { error: 'session_expired', message: 'x' }) : undefined));
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    const err = await c.conversations().catch((e) => e);
    expect(err).toBeInstanceOf(LamunError);
    expect(err).toMatchObject({ status: 401, code: 'session_expired' });
    expect(b.sessions).toHaveLength(2);
  });

  it('typed errors carry status and code; other 401s are not retried', async () => {
    const b = backend((r) => (r.path === '/v1/widget/session' && r.method === 'POST' ? json(401, { error: 'identity_required', message: 'only verified' }) : undefined));
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    await expect(c.conversations()).rejects.toMatchObject({ status: 401, code: 'identity_required', message: 'only verified' });
    const net = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: (() => Promise.reject(new TypeError('offline'))) as any });
    await expect(net.session()).rejects.toMatchObject({ status: 0, code: 'network_error' });
  });

  it('identify sends user + user_hash with the current anon_id (history merge) and skips repeats after reload', async () => {
    const b = backend();
    const storage = memoryStorage();
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage, fetch: b.fetch });
    await c.conversations();
    const anon = b.sessions[0].anon_id;
    const user = { id: 'user-42', userHash: 'f'.repeat(64), name: 'Sari', attributes: { plan: 'pro' } };
    const info = await c.identify(user);
    expect(info.app.name).toBe('Toko');
    expect(b.sessions[1]).toEqual({ app_key: APP_KEY, anon_id: anon, user: { id: 'user-42', user_hash: 'f'.repeat(64), name: 'Sari', attributes: { plan: 'pro' } } });
    // The raw user_hash is never persisted.
    for (const k of ['anon_id', 'token', 'uid', 'fp']) expect(storage.getItem(K(k)) || '').not.toContain('f'.repeat(64));

    const c2 = createClient({ appKey: APP_KEY, baseUrl: BASE, storage, fetch: b.fetch });
    await c2.identify(user);
    expect(b.sessions).toHaveLength(2); // same user + same details: reuse the token
    await c2.identify({ ...user, name: 'Sari W.' });
    expect(b.sessions).toHaveLength(3);
  });

  it('a different user on the same device gets a fresh anon_id; logout drops the token and rotates anon_id', async () => {
    const b = backend();
    const storage = memoryStorage();
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage, fetch: b.fetch });
    await c.identify({ id: 'a', userHash: 'h1' });
    await c.identify({ id: 'b', userHash: 'h2' });
    expect(b.sessions[1].anon_id).not.toBe(b.sessions[0].anon_id);

    const before = storage.getItem(K('anon_id'));
    c.logout();
    expect(storage.getItem(K('token'))).toBeNull();
    expect(storage.getItem(K('anon_id'))).not.toBe(before);
    await c.conversations();
    expect(b.sessions[2].user).toBeUndefined();
    expect(b.sessions[2].anon_id).toBe(storage.getItem(K('anon_id')));
  });

  it('identify with a bad hash rejects and leaves the client usable anonymously', async () => {
    const b = backend((r) => (r.path === '/v1/widget/session' && r.body?.user ? json(401, { error: 'identity_invalid', message: 'no' }) : undefined));
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    await expect(c.identify({ id: 'u', userHash: 'bad' })).rejects.toMatchObject({ code: 'identity_invalid' });
    await expect(c.conversations()).resolves.toEqual([]);
  });
});

describe('send', () => {
  it('generates a client_id and reuses it on automatic retries', async () => {
    let fails = 2;
    const b = backend((r) => (r.method === 'POST' && r.path.endsWith('/messages') && fails-- > 0 ? json(503, { error: 'unavailable', message: '' }) : undefined));
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    const msg = await c.send('cv_1', 'Halo');
    const posts = b.calls.filter((r) => r.method === 'POST' && r.path.endsWith('/messages'));
    expect(posts).toHaveLength(3);
    const ids = new Set(posts.map((p) => p.body.client_id));
    expect(ids.size).toBe(1);
    expect([...ids][0]).toMatch(/^[A-Za-z0-9_.:-]{1,64}$/);
    expect(msg.client_id).toBe(posts[0].body.client_id);
    expect(posts[0].body).toEqual({ body: 'Halo', client_id: posts[0].body.client_id });
  });

  it('reuses a caller-supplied client_id (manual retry) and a new one per new message', async () => {
    const b = backend((r) => (r.method === 'POST' && r.path.endsWith('/messages') && r.body.client_id === 'c_fail' ? Promise.reject(new TypeError('offline')) : undefined));
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    await expect(c.send('cv_1', 'x', { clientId: 'c_fail', retries: 0 })).rejects.toMatchObject({ status: 0, code: 'network_error' });
    await c.send('cv_1', 'a', { clientId: 'c_same' });
    await c.send('cv_1', 'a', { clientId: 'c_same' });
    await c.send('cv_1', 'b');
    const ids = b.calls.filter((r) => r.method === 'POST' && r.path.endsWith('/messages')).map((r) => r.body.client_id);
    expect(ids.slice(0, 3)).toEqual(['c_fail', 'c_same', 'c_same']);
    expect(ids[3]).not.toBe('c_same');
  });

  it('does not retry 4xx validation errors', async () => {
    const b = backend((r) => (r.method === 'POST' && r.path.endsWith('/messages') ? json(400, { error: 'invalid', message: 'body' }) : undefined));
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    await expect(c.send('cv_1', '')).rejects.toMatchObject({ status: 400, code: 'invalid' });
    expect(b.calls.filter((r) => r.method === 'POST' && r.path.endsWith('/messages'))).toHaveLength(1);
  });

  it('builds message queries', async () => {
    const b = backend();
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    await c.messages('cv_1', { after: 5 });
    await c.messages('cv_1', { before: 9, limit: 20 });
    await c.messages('cv_1');
    expect(b.calls.filter((r) => r.path.includes('/messages')).map((r) => r.path)).toEqual([
      '/v1/widget/conversations/cv_1/messages?after=5',
      '/v1/widget/conversations/cv_1/messages?before=9&limit=20',
      '/v1/widget/conversations/cv_1/messages',
    ]);
  });
});

describe('subscribe', () => {
  it('streams with fetch + Bearer header, parses events, honours reconnect and flags resumed streams', async () => {
    let streams = 0;
    const b = backend((r) => {
      if (r.path !== '/v1/widget/stream') return undefined;
      streams++;
      if (streams === 1)
        return sse(['retry: 10\nevent: ready\ndata: {}\n\n: ping\n\nevent: message.cre', 'ated\ndata: {"type":"message.created","conversation_id":"cv_1","message_id":"m9"}\n\nevent: reconnect\ndata: {}\n\n'], { keepOpen: true, signal: r.signal });
      return sse(['event: ready\ndata: {}\n\nevent: resync\ndata: {"type":"resync"}\n\n'], { keepOpen: true, signal: r.signal });
    });
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    const events: StreamEvent[] = [];
    const stop = c.subscribe((e) => events.push(e), { minDelayMs: 5 });
    await until(() => events.length >= 4);
    stop();
    expect(events).toEqual([
      { type: 'ready', data: {}, reconnected: false },
      { type: 'message.created', data: { type: 'message.created', conversation_id: 'cv_1', message_id: 'm9' } },
      { type: 'ready', data: {}, reconnected: true },
      { type: 'resync', data: { type: 'resync' } },
    ]);
    const s = b.calls.filter((r) => r.path === '/v1/widget/stream');
    expect(s).toHaveLength(2);
    expect(s[0].headers.authorization).toBe('Bearer vt_token1');
    expect(s[0].headers.accept).toBe('text/event-stream');
    expect(s[1].signal?.aborted).toBe(true);
  });

  it('re-creates an expired session and reconnects with backoff after errors', async () => {
    let streams = 0;
    const errors: unknown[] = [];
    const b = backend((r) => {
      if (r.path !== '/v1/widget/stream') return undefined;
      streams++;
      if (streams === 1) return json(401, { error: 'session_expired', message: '' });
      if (streams === 2) return json(502, { error: 'bad_gateway', message: '' });
      return sse(['event: ready\ndata: {}\n\n'], { keepOpen: true, signal: r.signal });
    });
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    const events: StreamEvent[] = [];
    const stop = c.subscribe((e) => events.push(e), { minDelayMs: 5, maxDelayMs: 20, onError: (e) => errors.push(e) });
    await until(() => events.length === 1);
    stop();
    expect(b.sessions).toHaveLength(2);
    expect(b.sessions[1].anon_id).toBe(b.sessions[0].anon_id);
    expect(errors.map((e: any) => e.code)).toEqual(['session_expired', 'bad_gateway']);
    expect(b.calls.filter((r) => r.path === '/v1/widget/stream').map((r) => r.headers.authorization)).toEqual(['Bearer vt_token1', 'Bearer vt_token2', 'Bearer vt_token2']);
  });

  it('stops on permanent errors and restarts immediately when the session changes', async () => {
    const b = backend((r) => (r.path === '/v1/widget/stream' ? sse(['event: ready\ndata: {}\n\n'], { keepOpen: true, signal: r.signal }) : undefined));
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    const events: StreamEvent[] = [];
    const stop = c.subscribe((e) => events.push(e), { minDelayMs: 10000 });
    await until(() => events.length === 1);
    await c.identify({ id: 'u1', userHash: 'h' });
    await until(() => events.length === 2);
    stop();
    const s = b.calls.filter((r) => r.path === '/v1/widget/stream');
    expect(s.map((r) => r.headers.authorization)).toEqual(['Bearer vt_token1', 'Bearer vt_token2']);

    const b2 = backend((r) => (r.path === '/v1/widget/stream' ? json(403, { error: 'origin_not_allowed', message: '' }) : undefined));
    const c2 = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b2.fetch });
    const errs: any[] = [];
    c2.subscribe(() => {}, { minDelayMs: 1, onError: (e) => errs.push(e) });
    await until(() => errs.length === 1);
    await new Promise((r) => setTimeout(r, 30));
    expect(errs).toHaveLength(1);
    expect(b2.calls.filter((r) => r.path === '/v1/widget/stream')).toHaveLength(1);
  });
});
