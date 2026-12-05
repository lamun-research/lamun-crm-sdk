import { describe, expect, it, vi } from 'vitest';
import { createClient, LamunError, memoryStorage } from '../src';
import { APP_KEY, json, mockFetch, sessionBody, sse, until } from './helpers';

const BASE = 'https://crm.test';

function backend(live: Set<string>) {
  return mockFetch((r) => {
    if (r.method === 'POST' && r.path === '/v1/widget/session') {
      live.add('vt_token1');
      return json(201, sessionBody(1));
    }
    const tok = (r.headers.authorization || '').replace('Bearer ', '');
    if (!live.has(tok)) return json(401, { error: 'session_expired', message: '' });
    if (r.path === '/v1/widget/session') return json(200, { contact: { id: 'ct_' + tok, name: '', email: '', verified: false }, app: sessionBody(0).app });
    if (r.path === '/v1/widget/conversations') return json(200, { conversations: [] });
    if (r.path === '/v1/widget/stream') return sse(['event: ready\ndata: {}\n\n'], { keepOpen: true, signal: r.signal });
    if (r.path === '/v1/widget/events') return json(202);
    return json(404, { error: 'not_found', message: '' });
  });
}

describe('createClient: platform headers', () => {
  it('sends X-Lamun-Platform / X-Lamun-App-Id on every widget request of a desktop app', async () => {
    const b = backend(new Set());
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch, platform: { os: 'windows', appId: 'com.toko.desktop' } });
    await c.conversations();
    await c.track('buka');
    const events: unknown[] = [];
    const stop = c.subscribe((e) => events.push(e));
    await until(() => events.length === 1);
    stop();
    expect(b.calls.map((r) => r.path)).toEqual(['/v1/widget/session', '/v1/widget/conversations', '/v1/widget/events', '/v1/widget/stream']);
    for (const r of b.calls) {
      expect(r.headers['x-lamun-platform']).toBe('windows');
      expect(r.headers['x-lamun-app-id']).toBe('com.toko.desktop');
      expect(r.headers['x-lamun-app-cert']).toBeUndefined();
    }
    expect(b.calls[1].headers.authorization).toBe('Bearer vt_token1');
  });

  it('maps android cert and iOS team id; web clients send nothing', async () => {
    const a = backend(new Set());
    await createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: a.fetch, platform: { os: 'android', appId: 'com.toko.app', cert: 'AB:CD:EF' } }).session();
    expect(a.calls[0].headers).toMatchObject({ 'x-lamun-platform': 'android', 'x-lamun-app-id': 'com.toko.app', 'x-lamun-app-cert': 'AB:CD:EF' });

    const i = backend(new Set());
    await createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: i.fetch, platform: { os: 'ios', appId: 'com.toko.app', teamId: 'ABCDE12345' } }).session();
    expect(i.calls[0].headers).toMatchObject({ 'x-lamun-platform': 'ios', 'x-lamun-app-id': 'com.toko.app', 'x-lamun-team-id': 'ABCDE12345' });
    const i2 = backend(new Set());
    await createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: i2.fetch, platform: { os: 'ios', appId: 'com.toko.app' } }).session();
    expect(i2.calls[0].headers['x-lamun-team-id']).toBeUndefined();

    const w = backend(new Set());
    await createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: w.fetch }).session();
    expect(Object.keys(w.calls[0].headers).filter((k) => k.startsWith('x-lamun'))).toEqual([]);
  });

  it('rejects an invalid platform early', () => {
    expect(() => createClient({ appKey: APP_KEY, platform: { os: 'web', appId: 'x.y' } as any })).toThrow(LamunError);
    expect(() => createClient({ appKey: APP_KEY, platform: { os: 'linux', appId: '' } })).toThrow(/appId/);
    expect(() => createClient({ appKey: APP_KEY, platform: { os: 'android', appId: 'a.b' } as any })).toThrow(/cert/);
  });
});

describe('createClient: seeded token', () => {
  it('uses the given token, never creates a session, reports expiry and resumes with setToken', async () => {
    const live = new Set(['vt_seed']);
    const b = backend(live);
    const storage = memoryStorage();
    const expired = vi.fn();
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage, fetch: b.fetch, token: 'vt_seed', onSessionExpired: expired });
    const info = await c.session();
    expect(info.contact.id).toBe('ct_vt_seed');
    expect(b.calls.map((r) => `${r.method} ${r.path} ${r.headers.authorization}`)).toEqual(['GET /v1/widget/session Bearer vt_seed']);

    live.clear();
    await expect(c.conversations()).rejects.toMatchObject({ status: 401, code: 'session_expired' });
    expect(expired).toHaveBeenCalledTimes(1);
    // no token now: fails without a request and without creating a session
    const n = b.calls.length;
    await expect(c.track('x')).rejects.toMatchObject({ code: 'session_expired' });
    expect(b.calls.length).toBe(n);
    expect(expired).toHaveBeenCalledTimes(1);
    await expect(c.identify({ id: 'u', userHash: 'h' })).rejects.toMatchObject({ code: 'invalid' });
    expect(b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/session')).toBe(false);

    const seen: any[] = [];
    c.onSession((s) => seen.push(s));
    live.add('vt_fresh');
    const resumed = await c.setToken('vt_fresh');
    expect(resumed.contact.id).toBe('ct_vt_fresh');
    expect(seen).toEqual([resumed]);
    await c.conversations();
    expect(b.calls[b.calls.length - 1].headers.authorization).toBe('Bearer vt_fresh');
    expect(storage.getItem(`lamun_crm:${APP_KEY}:token`)).toBe('vt_fresh'); // explicit storage is used as given
  });

  it('does not touch localStorage by default when seeded', async () => {
    const ls = { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn() };
    vi.stubGlobal('localStorage', ls);
    try {
      const b = backend(new Set(['vt_seed']));
      await createClient({ appKey: APP_KEY, baseUrl: BASE, fetch: b.fetch, token: 'vt_seed' }).session();
      expect(ls.setItem).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
