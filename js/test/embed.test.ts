// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { memoryStorage } from '../src';
import { install } from '../src/embed-core';
import { APP_KEY, json, mockFetch, sessionBody, sse, until } from './helpers';

afterEach(() => {
  (window as any).LamunCRM?.shutdown?.();
  delete (window as any).LamunCRM;
  document.body.innerHTML = '';
});

function backend() {
  return mockFetch((r) => {
    if (r.path === '/v1/widget/session') return json(201, sessionBody(1));
    if (r.path === '/v1/widget/stream') return sse(['event: ready\ndata: {}\n\n'], { keepOpen: true, signal: r.signal });
    if (r.path === '/v1/widget/conversations') return json(200, { conversations: [] });
    if (r.path === '/v1/widget/events') return json(202);
    return json(404, { error: 'not_found', message: '' });
  });
}

describe('widget.js loader', () => {
  it('replays calls queued by the stub, identifying before the first session', async () => {
    // the snippet customers paste:
    // window.LamunCRM=window.LamunCRM||function(){(LamunCRM.q=LamunCRM.q||[]).push(arguments)}
    const w = window as any;
    w.LamunCRM = function () {
      // eslint-disable-next-line prefer-rest-params
      (w.LamunCRM.q = w.LamunCRM.q || []).push(arguments);
    };
    w.LamunCRM('identify', { id: 'user-42', userHash: 'a'.repeat(64), name: 'Sari' });
    w.LamunCRM('track', 'checkout', { total: 150000 });
    w.LamunCRM('open');

    const s = document.createElement('script');
    s.setAttribute('data-app-key', APP_KEY);
    s.setAttribute('data-base-url', 'https://crm.test');
    document.body.appendChild(s);

    const b = backend();
    const g = install(window, { fetch: b.fetch, storage: memoryStorage() });
    expect(w.LamunCRM).toBe(g);
    expect(typeof g.identify).toBe('function');

    await until(() => b.calls.some((r) => r.path === '/v1/widget/events'));
    const sessions = b.calls.filter((r) => r.path === '/v1/widget/session');
    expect(sessions).toHaveLength(1);
    expect(sessions[0].body.user).toEqual({ id: 'user-42', user_hash: 'a'.repeat(64), name: 'Sari' });
    expect(b.calls.find((r) => r.path === '/v1/widget/events')!.body).toEqual({ name: 'checkout', properties: { total: 150000 } });
    expect(sessions[0].url).toBe('https://crm.test/v1/widget/session');
    await until(() => document.querySelector('[data-lamun-crm]') !== null);

    // after load the same global keeps working, both call styles
    await g('track', 'page.view');
    await g.track('page.view2');
    expect(b.calls.filter((r) => r.path === '/v1/widget/events')).toHaveLength(3);

    g.shutdown();
    expect(document.querySelector('[data-lamun-crm]')).toBeNull();
    expect(install(window)).toBe(g); // idempotent
  });

  it('waits for an explicit boot when the script tag has no key', async () => {
    const b = backend();
    const g = install(window, { fetch: b.fetch, storage: memoryStorage() });
    const p = g.track('early');
    expect(b.calls).toHaveLength(0);
    g('boot', { appKey: APP_KEY, baseUrl: 'https://crm.test', locale: 'en' });
    await p;
    expect(b.calls.some((r) => r.path === '/v1/widget/events')).toBe(true);
  });
});
