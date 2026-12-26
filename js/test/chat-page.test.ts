// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from '../src';
import { bridgeOf, startChatPage } from '../src/chat-page';
import { install } from '../src/embed-core';
import { APP_KEY, json, mockFetch, sse, until } from './helpers';

afterEach(() => {
  const w = window as any;
  w.LamunCRM?.shutdown?.();
  delete w.LamunCRM;
  delete w.LamunCRMBridge;
  delete w.webkit;
  document.body.innerHTML = '';
});

function open(fragment: string) {
  document.body.innerHTML = '<p id="lc-msg">Memuat…</p>';
  history.replaceState(null, '', '/chat.html' + fragment);
}

function backend(live: Set<string>) {
  return mockFetch((r) => {
    if (r.method === 'POST' && r.path === '/v1/widget/session') return json(201, {});
    const tok = (r.headers.authorization || '').replace('Bearer ', '');
    if (!live.has(tok)) return json(401, { error: 'session_expired', message: 'expired' });
    if (r.path === '/v1/widget/session') return json(200, { contact: { id: 'ct_1', name: '', email: '', verified: false }, app: { name: 'Toko', settings: {}, identity_required: false, online: true } });
    if (r.path === '/v1/widget/conversations') return json(200, { conversations: [{ id: 'cv_1', status: 'open', preview: 'Hai', last_message_at: '2026-12-05T10:00:00Z', contact_unread: 2 }] });
    if (r.path === '/v1/widget/stream') return sse(['event: ready\ndata: {}\n\n'], { keepOpen: true, signal: r.signal });
    return json(404, { error: 'not_found', message: '' });
  });
}

describe('hosted chat page', () => {
  it('boots page mode with the fragment token, strips the fragment and talks to the bridge', async () => {
    const posted: any[] = [];
    (window as any).LamunCRMBridge = { postMessage: (s: string) => posted.push(JSON.parse(s)) };
    open(`#app_key=${APP_KEY}&token=vt_seed12345&locale=id`);
    expect(startChatPage(window)).toBe(true);
    expect(location.hash).toBe('');
    expect(location.pathname).toBe('/chat.html');

    const b = backend(new Set(['vt_seed12345']));
    install(window, { fetch: b.fetch, storage: memoryStorage() }); // what /widget.js does on load
    await until(() => posted.some((m) => m.type === 'ready'));
    await until(() => posted.some((m) => m.type === 'unread' && m.count === 2));
    expect(b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/session')).toBe(false);
    expect(b.calls.every((r) => r.headers.authorization === 'Bearer vt_seed12345')).toBe(true);
    expect(b.calls[0].url.startsWith(location.origin + '/v1/widget/')).toBe(true);

    const host = document.querySelector('[data-lamun-crm]') as HTMLElement;
    expect(host.getAttribute('data-mode')).toBe('page');
    // the page shows the open conversation at once, so its replies count as read
    await until(() => (window as any).LamunCRM.unreadCount() === 0);
    expect(b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/conversations/cv_1/read')).toBe(true);
  });

  it('reports session_expired instead of creating a session, then resumes with setToken', async () => {
    const posted: string[] = [];
    (window as any).webkit = { messageHandlers: { LamunCRMBridge: { postMessage: (s: string) => posted.push(s) } } };
    open(`#app_key=${APP_KEY}&token=vt_old123456&locale=en`);
    startChatPage(window);
    const live = new Set<string>();
    const b = backend(live);
    install(window, { fetch: b.fetch, storage: memoryStorage() });
    await until(() => posted.includes('{"type":"session_expired"}'));
    expect(posted.filter((m) => m.includes('session_expired'))).toHaveLength(1);
    expect(posted).not.toContain('{"type":"ready"}');
    expect(document.documentElement.lang).toBe('en');
    expect(document.getElementById('lc-msg')!.textContent).toBe('Loading…');

    live.add('vt_new1234567');
    await (window as any).LamunCRM('setToken', 'vt_new1234567');
    await until(() => posted.includes('{"type":"ready"}'));
    await until(() => b.calls.some((r) => r.path === '/v1/widget/stream' && r.headers.authorization === 'Bearer vt_new1234567'));
    expect(b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/session')).toBe(false);

    // close button exists because a bridge is present
    const root = (document.querySelector('[data-lamun-crm]') as any).shadowRoot; // closed root: not reachable
    expect(root).toBeNull();
    (window as any).LamunCRM.close();
    await until(() => posted.includes('{"type":"close"}'));
  });

  it('shows a friendly error and does not boot without a token', () => {
    open(`#app_key=${APP_KEY}`);
    expect(startChatPage(window)).toBe(false);
    expect(document.getElementById('lc-msg')!.textContent).toBe('Sesi chat tidak ditemukan. Buka lagi dari aplikasi.');
    expect(((window as any).LamunCRM.q || []).length).toBe(0);
    open('#token=vt_x"><img src=x>&app_key=' + APP_KEY + '&locale=en');
    expect(startChatPage(window)).toBe(false);
    expect(document.getElementById('lc-msg')!.textContent).toBe('Chat session not found. Open it again from the app.');
    expect(document.querySelector('img')).toBeNull();
  });

  it('finds the bridge on Flutter/Android and iOS', () => {
    const w: any = {};
    expect(bridgeOf(w)).toBeNull();
    const f = vi.fn();
    w.webkit = { messageHandlers: { LamunCRMBridge: { postMessage: f } } };
    bridgeOf(w)!('{"type":"ready"}');
    expect(f).toHaveBeenCalledWith('{"type":"ready"}');
    const g = vi.fn();
    w.LamunCRMBridge = { postMessage: g };
    bridgeOf(w)!('x');
    expect(g).toHaveBeenCalledWith('x');
  });
});
