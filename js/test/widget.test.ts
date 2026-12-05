// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { memoryStorage } from '../src';
import { mountWidget, type WidgetHandle } from '../src/widget';
import { APP_KEY, json, mockFetch, sessionBody, sse, until, type Req } from './helpers';

let handles: WidgetHandle[] = [];
afterEach(() => {
  handles.forEach((h) => h.shutdown());
  handles = [];
  document.body.innerHTML = '';
});

const EVIL = '<img src=x onerror="alert(1)"><b>tebal</b> lihat https://lamun.id/promo?a=1&b=2. dan (http://ex.com/x_(y)) javascript:alert(1)';

function fakeBackend(opts: { settings?: any; contact?: any; convs?: any[]; messages?: Record<string, any[]>; fail?: (r: Req) => Response | undefined } = {}) {
  const sessions: any[] = [];
  let convs = opts.convs || [];
  const m = mockFetch((r) => {
    const f = opts.fail && opts.fail(r);
    if (f) return f;
    if (r.path === '/v1/widget/session' && r.method === 'POST') {
      sessions.push(r.body);
      return json(201, sessionBody(sessions.length, { app: { name: 'Toko Sari', settings: opts.settings || {}, identity_required: false }, contact: opts.contact || { id: 'ct_1', name: '', email: '', verified: false } }));
    }
    if (r.path === '/v1/widget/stream') return sse(['event: ready\ndata: {}\n\n'], { keepOpen: true, signal: r.signal });
    if (r.path === '/v1/widget/conversations' && r.method === 'GET') return json(200, { conversations: convs });
    if (r.path === '/v1/widget/conversations' && r.method === 'POST') {
      const conv = { id: 'cv_new', status: 'open', preview: r.body.body, last_message_at: new Date().toISOString(), contact_unread: 0 };
      convs = [conv];
      return json(201, { conversation: conv, message: { id: 'm_new', seq: 1, author_type: 'contact', author_name: '', body: r.body.body, client_id: r.body.client_id, created_at: new Date().toISOString() } });
    }
    const mm = r.path.match(/^\/v1\/widget\/conversations\/([^/]+)\/messages/);
    if (mm && r.method === 'GET') return json(200, { messages: (opts.messages || {})[mm[1]] || [] });
    if (mm && r.method === 'POST') return json(201, { message: { id: 'm_' + r.body.client_id, seq: 99, author_type: 'contact', author_name: '', body: r.body.body, client_id: r.body.client_id, created_at: new Date().toISOString() } });
    if (r.path.endsWith('/read')) return json(204);
    if (r.path === '/v1/widget/contact') return json(200, { contact: { id: 'ct_1', name: '', email: r.body.email, verified: false } });
    if (r.path === '/v1/widget/events') return json(202);
    return json(404, { error: 'not_found', message: '' });
  });
  return { ...m, sessions };
}

function mount(b: ReturnType<typeof fakeBackend>, extra: any = {}) {
  const w = mountWidget({ appKey: APP_KEY, baseUrl: 'https://crm.test', storage: memoryStorage(), shadow: 'open', clientOptions: { fetch: b.fetch }, ...extra });
  handles.push(w);
  const host = document.querySelector('[data-lamun-crm]') as HTMLElement;
  const root = host.shadowRoot as ShadowRoot;
  return { w, host, root, $: (s: string) => root.querySelector(s) as HTMLElement, $$: (s: string) => Array.from(root.querySelectorAll(s)) as HTMLElement[] };
}

const msg = (id: string, seq: number, author_type: string, body: string, author_name = 'Budi (CS)') => ({ id, conversation_id: 'cv_1', seq, author_type, author_name, body, created_at: '2026-12-05T10:00:00Z' });

describe('mountWidget', () => {
  it('renders launcher and panel inside a shadow root with app settings applied', async () => {
    const b = fakeBackend({ settings: { color: '#ffcc00', position: 'left', team_name: 'Tim Sari', greeting: 'Selamat datang!' } });
    const { host, root, $ } = mount(b);
    expect(host.hidden).toBe(true);
    await until(() => !host.hidden);
    expect(root.querySelector('style')!.textContent).toContain(':host');
    expect(document.head.querySelector('style')).toBeNull(); // nothing global
    expect($('.launcher').getAttribute('aria-label')).toBe('Buka chat');
    expect($('.panel').hidden).toBe(true);
    expect(host.getAttribute('data-pos')).toBe('left');
    expect(host.style.getPropertyValue('--c')).toBe('#ffcc00');
    expect(host.style.getPropertyValue('--fg')).toBe('#111827'); // dark text on yellow
    expect($('#lc-title').textContent).toBe('Tim Sari');
    expect($('.head p').textContent).toBe('Selamat datang!');
  });

  it('uses a closed shadow root by default', async () => {
    const b = fakeBackend();
    handles.push(mountWidget({ appKey: APP_KEY, storage: memoryStorage(), clientOptions: { fetch: b.fetch } }));
    const host = document.querySelector('[data-lamun-crm]') as HTMLElement;
    expect(host).not.toBeNull();
    expect(host.shadowRoot).toBeNull();
  });

  it('renders message text as text only and links http(s) URLs safely', async () => {
    const b = fakeBackend({
      convs: [{ id: 'cv_1', status: 'open', preview: EVIL, last_message_at: '2026-12-05T10:00:00Z', contact_unread: 1 }],
      messages: { cv_1: [msg('m1', 1, 'agent', EVIL)] },
    });
    const { root, $, $$, w, host } = mount(b);
    await until(() => !host.hidden && $$('.list button').length === 1);
    expect($('.list .pv').textContent).toBe(EVIL);
    expect(root.querySelector('img,b')).toBeNull();
    $$('.list button')[0].click();
    await until(() => $$('.msg').length === 2);
    const bubble = $$('.msg .bubble')[1];
    expect(bubble.textContent).toBe(EVIL);
    expect(root.querySelector('img,b,script')).toBeNull();
    const links = Array.from(bubble.querySelectorAll('a'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['https://lamun.id/promo?a=1&b=2', 'http://ex.com/x_(y)']);
    for (const a of links) {
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
      expect(a.getAttribute('target')).toBe('_blank');
    }
    expect($('.msg .who').textContent).toBe('Toko Sari'); // greeting bubble
    expect(w.isOpen()).toBe(false); // clicked list without opening via API is still fine
  });

  it('shows the unread badge, opens/closes with focus management and Esc', async () => {
    const b = fakeBackend({ convs: [{ id: 'cv_1', status: 'closed', preview: 'Halo', last_message_at: '2026-12-05T10:00:00Z', contact_unread: 3 }] });
    const unread: number[] = [];
    const { $, host, w } = mount(b, { onUnreadChange: (n: number) => unread.push(n) });
    await until(() => !host.hidden && !$('.badge').hidden);
    expect($('.badge').textContent).toBe('3');
    expect($('.launcher').getAttribute('aria-label')).toBe('Buka chat, 3 pesan belum dibaca');
    expect(unread).toContain(3);

    $('.launcher').click();
    expect(w.isOpen()).toBe(true);
    expect($('.panel').hidden).toBe(false);
    expect($('.launcher').getAttribute('aria-expanded')).toBe('true');
    expect($('.tag').textContent).toBe('Selesai');
    expect((host.shadowRoot as ShadowRoot).activeElement).toBe($('.primary'));

    $('.list button').click(); // open thread → marks read
    await until(() => b.calls.some((r) => r.path === '/v1/widget/conversations/cv_1/read'));
    expect($('.badge').hidden).toBe(true);
    expect((host.shadowRoot as ShadowRoot).activeElement).toBe($('textarea'));

    $('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(w.isOpen()).toBe(false);
    expect($('.panel').hidden).toBe(true);
    expect((host.shadowRoot as ShadowRoot).activeElement).toBe($('.launcher'));
  });

  it('sends with Enter (not Shift+Enter), shows optimistic state and retries with the same client_id', async () => {
    let failNext = true;
    const b = fakeBackend({
      fail: (r) => (r.method === 'POST' && r.path === '/v1/widget/conversations' && failNext ? json(400, { error: 'invalid', message: 'x' }) : undefined),
    });
    const { $, $$, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    const ta = $('textarea') as HTMLTextAreaElement;
    expect($('.log').getAttribute('role')).toBe('log');
    expect($('.log').getAttribute('aria-live')).toBe('polite');

    ta.value = 'baris satu';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
    expect(b.calls.filter((r) => r.method === 'POST' && r.path === '/v1/widget/conversations')).toHaveLength(0);

    ta.value = 'Halo, <b>stok</b> ada?';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(ta.value).toBe('');
    const mine = $$('.msg.me');
    expect(mine).toHaveLength(1);
    expect(mine[0].querySelector('.bubble')!.textContent).toBe('Halo, <b>stok</b> ada?');
    expect(mine[0].querySelector('.meta')!.textContent).toBe('Mengirim…');

    await until(() => !!$('.msg.me.failed'));
    expect($('.msg.me .meta').textContent).toContain('Gagal terkirim.');
    failNext = false;
    ($('.msg.me .link') as HTMLButtonElement).click();
    await until(() => !!$('[data-k="m:m_new"]'));
    const posts = b.calls.filter((r) => r.method === 'POST' && r.path === '/v1/widget/conversations');
    expect(posts).toHaveLength(2);
    expect(posts[1].body.client_id).toBe(posts[0].body.client_id);
    expect($$('.msg.me')).toHaveLength(1); // pending replaced by the stored message

    // follow-up messages go to the created conversation
    ta.value = 'kedua';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/conversations/cv_new/messages'));
    await until(() => $$('.msg.me').length === 2 && !$('.msg.me .meta')!.textContent!.includes('Mengirim'));
  });

  it('asks for an email after the first message when ask_email is on', async () => {
    const b = fakeBackend({ settings: { ask_email: true } });
    const { $, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    expect($('.ask').hidden).toBe(true);
    const ta = $('textarea') as HTMLTextAreaElement;
    ta.value = 'Halo';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => !$('.ask').hidden);
    const input = $('.ask input') as HTMLInputElement;
    input.value = 'bukan-email';
    $('.ask').dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => !$('.ask .err').hidden);
    expect($('.ask .err').textContent).toBe('Alamat email tidak valid.');
    input.value = 'sari@contoh.id';
    $('.ask').dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => b.calls.some((r) => r.method === 'PATCH'));
    expect(b.calls.find((r) => r.method === 'PATCH')!.body).toEqual({ email: 'sari@contoh.id' });
    await until(() => ($('.ask').textContent || '').includes('sari@contoh.id'));
  });

  it('supports English copy', async () => {
    const b = fakeBackend();
    const { $, host, w } = mount(b, { locale: 'en' });
    await until(() => !host.hidden);
    w.open();
    expect($('.launcher').getAttribute('aria-label')).toBe('Open chat');
    expect($('textarea').getAttribute('placeholder')).toBe('Write a message…');
    expect($('.primary')).toBeNull(); // no conversations yet: straight into a new thread
    expect($('.composer button').getAttribute('aria-label')).toBe('Send');
  });

  it('fetches new messages on message.created events', async () => {
    let push: ((s: string) => void) | null = null;
    const b = fakeBackend({
      convs: [{ id: 'cv_1', status: 'open', preview: 'a', last_message_at: '2026-12-05T10:00:00Z', contact_unread: 0 }],
      messages: { cv_1: [msg('m1', 1, 'contact', 'halo', '')] },
      fail: (r) => {
        if (r.path !== '/v1/widget/stream') return undefined;
        const enc = new TextEncoder();
        return new Response(new ReadableStream({ start: (c) => { c.enqueue(enc.encode('event: ready\ndata: {}\n\n')); push = (s) => c.enqueue(enc.encode(s)); } }), { status: 200 });
      },
    });
    const { $, $$, host, w } = mount(b);
    await until(() => !host.hidden && !!push);
    w.open();
    $('.list button').click();
    await until(() => $$('.msg').length === 2);
    b.calls.length = 0;
    push!('event: message.created\ndata: {"type":"message.created","conversation_id":"cv_1","message_id":"m2"}\n\n');
    await until(() => b.calls.some((r) => r.path === '/v1/widget/conversations/cv_1/messages?after=1'));
  });
});
