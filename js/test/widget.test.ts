// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from '../src';
import { fgFor, mountWidget, type WidgetHandle } from '../src/widget';
import { APP_KEY, json, mockFetch, sessionBody, sse, until, type Req } from './helpers';

let handles: WidgetHandle[] = [];
afterEach(() => {
  handles.forEach((h) => h.shutdown());
  handles = [];
  document.body.innerHTML = '';
});

const EVIL = '<img src=x onerror="alert(1)"><b>tebal</b> lihat https://lamun.id/promo?a=1&b=2. dan (http://ex.com/x_(y)) javascript:alert(1)';

function fakeBackend(opts: { settings?: any; app?: any; contact?: any; convs?: any[]; messages?: Record<string, any[]>; fail?: (r: Req) => Response | undefined } = {}) {
  const sessions: any[] = [];
  const app = () => ({ name: 'Toko Sari', settings: opts.settings || {}, identity_required: false, ...opts.app });
  let convs = opts.convs || [];
  const m = mockFetch((r) => {
    const f = opts.fail && opts.fail(r);
    if (f) return f;
    if (r.path === '/v1/widget/session' && r.method === 'POST') {
      sessions.push(r.body);
      return json(201, sessionBody(sessions.length, { app: app(), contact: opts.contact || { id: 'ct_1', name: '', email: '', verified: false } }));
    }
    if (r.path === '/v1/widget/session') return json(200, { app: app(), contact: opts.contact || { id: 'ct_1', name: '', email: '', verified: false } });
    if (r.path === '/v1/widget/stream') return sse(['event: ready\ndata: {}\n\n'], { keepOpen: true, signal: r.signal });
    if (r.path === '/v1/widget/conversations' && r.method === 'GET') return json(200, { conversations: convs });
    if (r.path === '/v1/widget/conversations' && r.method === 'POST') {
      const conv = { id: 'cv_new', contact_id: 'ct_new', status: 'open', preview: r.body.body, last_message_at: new Date().toISOString(), contact_unread: 0 };
      convs = [conv];
      return json(201, { conversation: conv, message: { id: 'm_new', seq: 1, author_type: 'contact', author_name: '', body: r.body.body, client_id: r.body.client_id, created_at: new Date().toISOString() } });
    }
    const mm = r.path.match(/^\/v1\/widget\/conversations\/([^/]+)\/messages/);
    if (mm && r.method === 'GET') return json(200, { messages: (opts.messages || {})[mm[1]] || [] });
    if (mm && r.method === 'POST') return json(201, { message: { id: 'm_' + r.body.client_id, seq: 99, author_type: 'contact', author_name: '', body: r.body.body, client_id: r.body.client_id, created_at: new Date().toISOString() } });
    if (r.path.endsWith('/read')) return json(204);
    if (r.path === '/v1/widget/contact') return json(200, { contact: { id: (opts.contact && opts.contact.id) || 'ct_1', name: r.body.name || '', email: r.body.email || '', phone: r.body.phone || '', verified: false } });
    if (r.path === '/v1/widget/contact/card') {
      if (r.body.email === 'tolak@contoh.id') return json(400, { error: 'invalid_email', message: 'invalid email address' });
      const base = opts.contact || { id: 'ct_1', name: '', email: '', verified: false };
      const skip = r.body.action === 'skip';
      const email = skip ? base.email : r.body.email || base.email;
      return json(200, { contact: { ...base, name: skip ? base.name : r.body.name || base.name, email, details_prompt: skip ? 'skipped' : 'submitted', transcript_opt_in: !skip && !!r.body.transcript && !!email } });
    }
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
    expect($('.head p').textContent).toBe('Biasanya membalas dalam beberapa menit');
    $('.launcher').click();
    expect($('.msg .bubble').textContent).toBe('Selamat datang!'); // greeting stays the first bubble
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
    expect(root.querySelector('img:not(.logo),b')).toBeNull();
    $$('.list button')[0].click();
    await until(() => $$('.msg').length === 2);
    const bubble = $$('.msg .bubble')[1];
    expect(bubble.textContent).toBe(EVIL);
    expect(root.querySelector('img:not(.logo),b,script')).toBeNull();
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

  it('shows the contact card after the first message, below the bot menu, in the page language', async () => {
    const bot = { ...msg('m_bot', 2, 'bot', '1. Lacak pesanan\n2. Bicara dengan tim', 'Bot'), conversation_id: 'cv_new', options: [{ value: '1', label: 'Lacak pesanan' }, { value: '2', label: 'Bicara dengan tim' }] };
    const b = fakeBackend({ settings: { ask_email: true, transcript_email: true }, messages: { cv_new: [{ ...msg('m_new', 1, 'contact', 'Olá', ''), conversation_id: 'cv_new' }, bot] } });
    const { $, $$, host, w } = mount(b, { clientOptions: { fetch: b.fetch, locale: 'pt-BR' } });
    await until(() => !host.hidden);
    w.open();
    expect($('.card')).toBeNull(); // nothing before the first message
    const ta = $('textarea') as HTMLTextAreaElement;
    ta.value = 'Olá';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => !!$('.card'));
    // bot reply and its quick replies come first, the card after them
    const log = Array.from($('.log').children) as HTMLElement[];
    const qr = log.findIndex((el) => el.classList.contains('qr'));
    expect(qr).toBeGreaterThan(-1);
    expect(log.findIndex((el) => el.classList.contains('card'))).toBe(qr + 1);
    expect($('.card p').textContent).toContain('Deixe seu nome e e-mail');
    expect($$('.card label').map((l) => l.textContent)).toEqual(['Nome', 'E-mail', 'Enviar uma cópia desta conversa para o meu e-mail']);
    const box = $('.card input[type=checkbox]') as HTMLInputElement;
    expect(box.checked).toBe(true);
    // quick replies keep working while the card is there
    ($$('.qr button')[0] as HTMLButtonElement).click();
    await until(() => b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/conversations/cv_new/messages' && r.body.body === '1'));
    await until(() => !!$('.card'));
    const [name, email] = $$('.card input') as HTMLInputElement[];
    name.value = 'Ana';
    email.value = 'nao-e-email';
    $('.card').dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => !$('.card .err').hidden);
    expect($('.card .err').textContent).toBe('Este endereço de e-mail não é válido.');
    expect(b.calls.some((r) => r.path === '/v1/widget/contact/card')).toBe(false);
    email.value = 'tolak@contoh.id'; // the server has the last word on the email format
    $('.card').dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => b.calls.some((r) => r.path === '/v1/widget/contact/card'));
    await until(() => $('.card .err').textContent === 'Este endereço de e-mail não é válido.' && !($('.card button[type=submit]') as HTMLButtonElement).disabled);
    email.value = 'ana@contoh.id';
    $('.card').dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => !$('.card'));
    const sent = b.calls.filter((r) => r.path === '/v1/widget/contact/card').pop()!;
    expect(sent.body).toEqual({ action: 'submit', name: 'Ana', email: 'ana@contoh.id', transcript: true });
    expect(sent.headers['x-lamun-locale']).toBe('pt-BR');
    expect($('.log').textContent).toContain('Enviaremos uma cópia para ana@contoh.id');
  });

  it('skips the contact card with one tap and never shows it again', async () => {
    const b = fakeBackend({ settings: { ask_email: true } });
    document.documentElement.lang = 'id'; // the host page language picks the card language
    const { $, $$, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    const ta = $('textarea') as HTMLTextAreaElement;
    ta.value = 'Halo';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => !!$('.card'));
    expect($('.card input[type=checkbox]')).toBeNull(); // the app does not email transcripts
    expect($$('.card button').map((x) => x.textContent)).toEqual(['Kirim', 'Lewati']);
    ($('.card .skip') as HTMLButtonElement).click();
    expect($('.card')).toBeNull();
    await until(() => b.calls.some((r) => r.path === '/v1/widget/contact/card'));
    expect(b.calls.find((r) => r.path === '/v1/widget/contact/card')!.body).toEqual({ action: 'skip' });
    ta.value = 'Lagi';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => b.calls.some((r) => r.path === '/v1/widget/conversations/cv_new/messages' && r.method === 'POST'));
    await until(() => $$('.msg.me').length === 2);
    expect($('.card')).toBeNull();
    document.documentElement.lang = '';
  });

  it('never shows the contact card to verified users or after it was answered', async () => {
    for (const contact of [{ id: 'ct_1', name: '', email: '', verified: true }, { id: 'ct_1', name: '', email: '', verified: false, details_prompt: 'skipped' }]) {
      const b = fakeBackend({ settings: { ask_email: true, transcript_email: true }, contact });
      const { $, host, w } = mount(b);
      await until(() => !host.hidden);
      w.open();
      const ta = $('textarea') as HTMLTextAreaElement;
      ta.value = 'Halo';
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await until(() => b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/conversations'));
      await until(() => !$('.msg.me .meta')!.textContent!.includes('Mengirim'));
      expect($('.card')).toBeNull();
      handles.pop()!.shutdown();
    }
  });

  it('shows the pre-chat form before the first message and saves the details', async () => {
    const b = fakeBackend({ settings: { ask_email: true, prechat: { name: 'required', email: 'optional', phone: 'required' } } });
    const { $, $$, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    expect($('.composer')).toBeNull();
    expect($$('.pre input').map((i) => i.getAttribute('name'))).toEqual(['name', 'email', 'phone']);
    expect($('.pre label[for=lc-pre-email]').textContent).toContain('opsional');
    const [name, , phone] = $$('.pre input') as HTMLInputElement[];
    name.value = 'Sari';
    $('.pre').dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => !$('.pre .err').hidden);
    expect($('.pre .err').textContent).toBe('Lengkapi kolom yang wajib diisi.');
    expect(phone.getAttribute('aria-invalid')).toBe('true');
    phone.value = 'abc';
    $('.pre').dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => $('.pre .err').textContent === 'Nomor HP tidak valid.');
    phone.value = '+62 812-3456-7890';
    $('.pre').dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => !!$('.composer'));
    expect(b.calls.find((r) => r.method === 'PATCH')!.body).toEqual({ name: 'Sari', phone: '+62 812-3456-7890' });
    expect($('.pre')).toBeNull();
    const ta = $('textarea') as HTMLTextAreaElement;
    ta.value = 'Halo';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/conversations'));
    await until(() => !$('.msg.me .meta')!.textContent!.includes('Mengirim'));
    expect($('.card')).toBeNull(); // the pre-chat form already offered the email
  });

  it('optional-only pre-chat form can be submitted empty once', async () => {
    const storage = memoryStorage();
    const b = fakeBackend({ settings: { prechat: { email: 'optional' } } });
    const { $, host, w } = mount(b, { storage });
    await until(() => !host.hidden);
    w.open();
    $('.pre').dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => !!$('.composer'));
    expect(b.calls.some((r) => r.method === 'PATCH')).toBe(false);
    expect(storage.getItem('lamun_crm_prechat:ct_1')).toBe('1');
  });

  it('skips the pre-chat form for verified users', async () => {
    const b = fakeBackend({ settings: { prechat: { name: 'required' } }, contact: { id: 'ct_1', name: 'Budi', email: '', verified: true } });
    const { $, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    expect($('.pre')).toBeNull();
    expect($('.composer')).not.toBeNull();
  });

  it('setContact() fills the details and lifts the pre-chat form', async () => {
    const b = fakeBackend({ settings: { prechat: { name: 'required' } } });
    const { $, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    expect($('.pre')).not.toBeNull();
    await w.setContact({ name: 'Sari' });
    expect(b.calls.find((r) => r.method === 'PATCH')!.body).toEqual({ name: 'Sari' });
    expect($('.pre')).toBeNull();
    expect($('.composer')).not.toBeNull();
  });

  it('supports English copy', async () => {
    const b = fakeBackend();
    const { $, host, w } = mount(b, { locale: 'en' });
    await until(() => !host.hidden);
    w.open();
    expect($('.launcher').getAttribute('aria-label')).toBe('Open chat');
    expect($('textarea').getAttribute('placeholder')).toBe('Write a message…');
    expect($('.primary')).toBeNull(); // no conversations yet: straight into a new thread
    expect($('.composer button[type=submit]').getAttribute('aria-label')).toBe('Send');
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
    const { $$, host, w } = mount(b);
    await until(() => !host.hidden && !!push);
    w.open(); // the open conversation opens directly
    await until(() => $$('.msg').length === 2);
    b.calls.length = 0;
    push!('event: message.created\ndata: {"type":"message.created","conversation_id":"cv_1","message_id":"m2"}\n\n');
    await until(() => b.calls.some((r) => r.path === '/v1/widget/conversations/cv_1/messages?after=1'));
  });
});

describe('anonymous visitor without a contact yet (contact.id "")', () => {
  const pending = { id: '', name: '', email: '', phone: '', verified: false };

  it('shows the widget, sends the first message and adopts the created contact', async () => {
    const storage = memoryStorage();
    const b = fakeBackend({ contact: pending, settings: { prechat: { email: 'optional' } } });
    const { $, host, w } = mount(b, { storage });
    await until(() => !host.hidden);
    w.open();
    $('.pre').dispatchEvent(new Event('submit', { cancelable: true }));
    await until(() => !!$('.composer'));
    const ta = $('textarea') as HTMLTextAreaElement;
    ta.value = 'Halo';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => !!$('[data-k="m:m_new"]'));
    expect((await w.client.session()).contact.id).toBe('ct_new');
    // only one session was made, and nothing was posted before the visitor wrote
    expect(b.sessions).toHaveLength(1);
    expect(b.calls.filter((r) => r.method !== 'GET').map((r) => r.method + ' ' + r.path)).toEqual(['POST /v1/widget/session', 'POST /v1/widget/conversations']);
  });

  it('setContact() lifts the pre-chat form when the contact is created by it', async () => {
    const b = fakeBackend({ contact: pending, settings: { prechat: { name: 'required' } } });
    const { $, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    expect($('.pre')).not.toBeNull();
    const c = await w.setContact({ name: 'Sari' });
    expect(c.id).toBe('ct_1');
    expect($('.pre')).toBeNull();
  });
});

describe('appearance and availability', () => {
  it('picks readable text colours by contrast', () => {
    expect(fgFor('#0f766e')).toBe('#ffffff');
    expect(fgFor('#ffcc00')).toBe('#111827');
    expect(fgFor('#ffffff')).toBe('#111827');
    expect(fgFor('#1e3a8a')).toBe('#ffffff');
    expect(fgFor('#8b8bff')).toBe('#111827'); // mid-light: dark text has more contrast
  });

  it('applies bubble colours, team name, launcher label and an https logo', async () => {
    const b = fakeBackend({
      settings: { color: '#1e3a8a', agent_bubble_color: '#111111', customer_bubble_color: '#fde68a', team_name: 'CS Toko', launcher_label: 'Chat dengan kami', online_text: 'Online sekarang' },
      app: { online: true, logo_url: 'https://crm.test/v1/widget/logo/pk?v=1' },
    });
    const { $, $$, host, w } = mount(b);
    await until(() => !host.hidden);
    const v = (k: string) => host.style.getPropertyValue(k);
    expect([v('--c'), v('--fg'), v('--ab'), v('--af'), v('--cb'), v('--cf')]).toEqual(['#1e3a8a', '#ffffff', '#111111', '#ffffff', '#fde68a', '#111827']);
    expect($('#lc-title').textContent).toBe('CS Toko');
    expect($('.label').hidden).toBe(false);
    expect($('.label').textContent).toBe('Chat dengan kami');
    expect($('.label').getAttribute('aria-hidden')).toBe('true'); // the launcher carries the accessible name
    const logos = $$('img.logo');
    expect(logos).toHaveLength(2);
    for (const l of logos) {
      expect(l.hidden).toBe(false);
      expect(l.getAttribute('src')).toBe('https://crm.test/v1/widget/logo/pk?v=1');
      expect(l.getAttribute('referrerpolicy')).toBe('no-referrer');
      expect(l.getAttribute('alt')).toBe('');
    }
    expect($('.launcher svg').hasAttribute('hidden')).toBe(true);
    expect($('.sdot').className).toBe('sdot on');
    expect($('.status').textContent).toBe('Online sekarang');
    $('.label').click();
    expect(w.isOpen()).toBe(true);
    expect($('.msg.sys')).toBeNull();
  });

  it('defaults: white agent bubbles with a border, customer = main colour, no label, no logo', async () => {
    const b = fakeBackend({ settings: { color: '#ffcc00', launcher_label: '' }, app: { logo_url: null } });
    const { $, $$, host } = mount(b);
    await until(() => !host.hidden);
    const v = (k: string) => host.style.getPropertyValue(k);
    expect([v('--ab'), v('--abd'), v('--cb'), v('--cf')]).toEqual(['#fff', '#e5e7eb', '#ffcc00', '#111827']);
    expect($('.label').hidden).toBe(true);
    expect($$('img.logo').every((l) => l.hidden && !l.getAttribute('src'))).toBe(true);
    expect($('.launcher svg').hasAttribute('hidden')).toBe(false);
    expect($('#lc-title').textContent).toBe('Toko Sari'); // app name
    expect($('.status').textContent).toBe('Biasanya membalas dalam beberapa menit'); // `online` absent = online
  });

  it('ignores non-https logos and falls back to the icon when the image fails', async () => {
    for (const bad of ['http://crm.test/logo.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA', '//evil.test/x.png']) {
      const b = fakeBackend({ app: { logo_url: bad } });
      const { $$, host, w } = mount(b);
      await until(() => !host.hidden);
      expect($$('img.logo').every((l) => l.hidden && !l.getAttribute('src'))).toBe(true);
      w.shutdown();
      document.body.innerHTML = '';
    }
    const b = fakeBackend({ app: { logo_url: 'https://crm.test/broken.png' } });
    const { $, $$, host } = mount(b);
    await until(() => !host.hidden);
    $$('img.logo')[0].dispatchEvent(new Event('error'));
    expect($$('img.logo').every((l) => l.hidden)).toBe(true);
    expect($('.launcher svg').hasAttribute('hidden')).toBe(false);
  });

  it('offline: grey dot, offline text and the away message at the end of the thread and on the list', async () => {
    const b = fakeBackend({
      app: { online: false },
      convs: [{ id: 'cv_1', status: 'open', preview: 'Halo', last_message_at: '2026-12-05T10:00:00Z', contact_unread: 0 }],
      messages: { cv_1: [msg('m1', 1, 'contact', 'Halo', ''), msg('m2', 2, 'agent', 'Ya?')] },
    });
    const { $, $$, host, w } = mount(b);
    await until(() => !host.hidden);
    expect($('.sdot').className).toBe('sdot');
    expect($('.status').textContent).toBe('Sedang offline');
    w.open(); // straight into the open conversation; the list shows the away note too
    ($('button[aria-label="Kembali ke daftar percakapan"]') as HTMLButtonElement).click();
    expect($('.note.away').textContent).toBe('Kami sedang offline. Tinggalkan pesan, kami akan membalas secepatnya.');
    $('.list button').click();
    await until(() => $$('.msg').length === 4);
    const all = $$('.msg');
    expect(all[0].querySelector('.bubble')!.textContent).toBe('Halo! Ada yang bisa kami bantu?'); // greeting first
    expect(all[3].classList.contains('sys')).toBe(true);
    expect(all[3].textContent).toBe('Kami sedang offline. Tinggalkan pesan, kami akan membalas secepatnya.');
    // a new message is inserted before the away bubble
    const ta = $('textarea') as HTMLTextAreaElement;
    ta.value = 'Masih ada?';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const after = $$('.msg');
    expect(after[after.length - 1].classList.contains('sys')).toBe(true);
    expect(after[after.length - 2].textContent).toContain('Masih ada?');
  });

  it('custom offline copy, English defaults, and away message on the empty state', async () => {
    const b = fakeBackend({ app: { online: false }, settings: { offline_text: 'Tutup, buka lagi jam 8', away_message: 'Tinggalkan pesan ya!' } });
    const { $, $$, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    expect($('.status').textContent).toBe('Tutup, buka lagi jam 8');
    expect($$('.msg').map((m) => m.textContent)).toEqual(['Toko SariHalo! Ada yang bisa kami bantu?', 'Tinggalkan pesan ya!']);
    w.shutdown();

    const en = fakeBackend({ app: { online: false } });
    const m2 = mount(en, { locale: 'en' });
    await until(() => !m2.host.hidden);
    m2.w.open();
    expect(m2.$('.status').textContent).toBe('Offline');
    expect(m2.$('.msg.sys').textContent).toBe("We're offline right now. Leave a message and we'll reply as soon as we can.");
  });

  it('re-reads the app on open and every 5 minutes while open', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    try {
      const app: any = { online: true };
      const b = fakeBackend({ app });
      const { $, host, w } = mount(b);
      await until(() => !host.hidden);
      const gets = () => b.calls.filter((r) => r.method === 'GET' && r.path === '/v1/widget/session').length;
      w.open();
      expect(gets()).toBe(0); // just loaded at boot
      w.close();
      vi.setSystemTime(Date.now() + 60_000);
      app.online = false;
      w.open();
      await until(() => $('.status').textContent === 'Sedang offline');
      expect(gets()).toBe(1);
      expect($('.msg.sys')).not.toBeNull();
      app.online = true;
      vi.advanceTimersByTime(300_000);
      await until(() => $('.status').textContent === 'Biasanya membalas dalam beberapa menit');
      expect(gets()).toBe(2);
      expect($('.msg.sys')).toBeNull();
      w.close();
      vi.advanceTimersByTime(600_000);
      expect(gets()).toBe(2); // stops while closed
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('page mode', () => {
  it('fills the page, starts open, has no launcher and no close button without onClose', async () => {
    const b = fakeBackend();
    const ready = vi.fn();
    const { $, host, w } = mount(b, { mode: 'page', onReady: ready });
    await until(() => !host.hidden && ready.mock.calls.length === 1);
    expect(host.getAttribute('data-mode')).toBe('page');
    expect(w.isOpen()).toBe(true);
    expect($('.panel').hidden).toBe(false);
    expect($('.head .icon[aria-label="Tutup chat"]').hidden).toBe(true);
    expect($('.label').hidden).toBe(true);
    w.close();
    w.toggle();
    expect(w.isOpen()).toBe(true);
    expect((host.shadowRoot as ShadowRoot).activeElement).toBeNull(); // no auto-focus (keyboard) on load
  });

  it('shows a close button that calls onClose', async () => {
    const b = fakeBackend();
    const onClose = vi.fn();
    const { $, host, w } = mount(b, { mode: 'page', onClose });
    await until(() => !host.hidden);
    const btn = $('.head .icon[aria-label="Tutup chat"]');
    expect(btn.hidden).toBe(false);
    btn.click();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(w.isOpen()).toBe(true);
  });
});

describe('host visibility', () => {
  it('keeps the hidden host hidden despite all:initial on :host', async () => {
    const { CSS } = await import('../src/widget/styles');
    const css = CSS;
    expect(css).toContain(':host([hidden]){display:none!important}');
  });
});

describe('auto-respond bot quick replies', () => {
  const menu = {
    ...msg('m2', 2, 'bot', 'Hi! Choose:\n\n1. Help A\n2. Help B', 'Support Bot'),
    options: [{ value: '1', label: 'Help A' }, { value: '2', label: 'Help B' }],
  };

  it('shows buttons under the latest bot menu and sends the number when tapped', async () => {
    document.documentElement.lang = 'pt-BR';
    const b = fakeBackend({
      convs: [{ id: 'cv_1', status: 'open', preview: 'a', last_message_at: '2026-12-05T10:00:00Z', contact_unread: 0 }],
      messages: { cv_1: [msg('m1', 1, 'contact', 'oi', ''), menu] },
    });
    const { $$, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    await until(() => $$('.qr button').length === 2);
    const btn = $$('.qr button')[1];
    expect(btn.textContent).toBe('2.Help B');
    expect(btn.getAttribute('aria-label')).toBe('2. Help B');
    btn.click();
    await until(() => b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/conversations/cv_1/messages'));
    const sent = b.calls.find((r) => r.method === 'POST' && r.path === '/v1/widget/conversations/cv_1/messages')!;
    expect(sent.body.body).toBe('2');
    expect(sent.headers['x-lamun-locale']).toBe('pt-BR');
    // the visitor's own message is now the latest: buttons are gone
    await until(() => $$('.qr button').length === 0);
    document.documentElement.lang = '';
  });

  it('shows no buttons when the latest message is not a bot menu', async () => {
    const b = fakeBackend({
      convs: [{ id: 'cv_1', status: 'open', preview: 'a', last_message_at: '2026-12-05T10:00:00Z', contact_unread: 0 }],
      messages: { cv_1: [menu, msg('m3', 3, 'agent', 'Hello, Budi here')] },
    });
    const { $$, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    await until(() => $$('.msg').length === 3);
    expect($$('.qr').length).toBe(0);
  });
});

describe('one open conversation per visitor', () => {
  it('opens the open conversation directly and the list offers to continue it', async () => {
    const b = fakeBackend({
      convs: [
        { id: 'cv_1', status: 'open', preview: 'Masih ada?', last_message_at: '2026-12-05T11:00:00Z', contact_unread: 0 },
        { id: 'cv_0', status: 'closed', preview: 'Lama', last_message_at: '2026-12-01T10:00:00Z', contact_unread: 0 },
      ],
      messages: { cv_1: [msg('m1', 1, 'contact', 'Halo', ''), msg('m2', 2, 'agent', 'Ya?')] },
    });
    const { $, $$, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    await until(() => $$('.msg').length === 3); // greeting + 2
    expect(b.calls.some((r) => r.path.startsWith('/v1/widget/conversations/cv_1/messages'))).toBe(true);
    // Back on the list the main button continues the open conversation instead of starting another.
    ($('button[aria-label="Kembali ke daftar percakapan"]') as HTMLButtonElement).click();
    const primary = $('button.primary');
    expect(primary.textContent).toBe('Lanjutkan percakapan');
    primary.click();
    await until(() => $$('.msg').length === 3);
    const ta = $('textarea') as HTMLTextAreaElement;
    ta.value = 'Halo lagi';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/conversations/cv_1/messages'));
    expect(b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/conversations')).toBe(false);
  });

  it('after everything is resolved the list starts a new conversation', async () => {
    const b = fakeBackend({
      convs: [{ id: 'cv_0', status: 'closed', preview: 'Lama', last_message_at: '2026-12-01T10:00:00Z', contact_unread: 0 }],
    });
    const { $, $$, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    expect($$('.list button').length).toBe(1); // the list, not a thread
    const primary = $('button.primary');
    expect(primary.textContent).toBe('Kirim pesan baru');
    primary.click();
    const ta = $('textarea') as HTMLTextAreaElement;
    ta.value = 'Pertanyaan baru';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/conversations'));
  });

  it('a message the server adds to an open conversation shows that conversation whole', async () => {
    // This tab did not know the conversation (opened in another tab): the server joins it.
    const history = [msg('m1', 1, 'contact', 'Halo', ''), msg('m2', 2, 'agent', 'Ya, ada yang bisa dibantu?')];
    let sentKey = '';
    const b = fakeBackend({
      messages: { cv_1: history },
      fail: (r) => {
        if (r.path !== '/v1/widget/conversations' || r.method !== 'POST') return undefined;
        sentKey = r.body.client_id;
        const added = { ...msg('m3', 3, 'contact', r.body.body, ''), client_id: sentKey };
        history.push(added);
        return new Response(JSON.stringify({ continued: true, message: added,
          conversation: { id: 'cv_1', contact_id: 'ct_1', status: 'open', preview: r.body.body, last_message_at: '2026-12-05T11:00:00Z', contact_unread: 0 } }),
          { status: 201, headers: { 'content-type': 'application/json' } });
      },
    });
    const { $, $$, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    const ta = $('textarea') as HTMLTextAreaElement;
    ta.value = 'Saya lagi';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await until(() => $$('.msg').some((m) => m.textContent!.includes('Ya, ada yang bisa dibantu?')));
    const texts = $$('.msg').map((m) => m.textContent);
    expect(texts.filter((x) => x!.includes('Saya lagi'))).toHaveLength(1); // no pending copy left behind
    expect(b.calls.some((r) => r.path === '/v1/widget/conversations/cv_1/messages')).toBe(true); // full load, no after=
  });
});

describe('attachments', () => {
  const LIMITS = { max_files: 5, image_bytes: 10e6, video_bytes: 50e6, file_bytes: 20e6, accept: 'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime,.pdf,.txt,.csv,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx' };
  const att = (n: number, kind: string, extra: any = {}) => ({ id: 'att_' + n, name: 'f' + n, content_type: '', kind, size: 2048, url: 'https://crm.test/v1/files/att_' + n + '?exp=1&sig=s', ...extra });

  function withUploads(extra: any = {}, upload?: (r: Req) => Response) {
    let n = 0;
    return fakeBackend({
      app: { attachments: LIMITS },
      ...extra,
      fail: (r: Req) => {
        if (r.path.startsWith('/v1/widget/attachments')) return upload ? upload(r) : json(201, { attachment: att(++n, 'image', { name: decodeURIComponent(r.path.split('name=')[1]) }) });
        if (r.path === '/v1/widget/conversations' && r.method === 'POST') {
          const conv = { id: 'cv_new', contact_id: 'ct_new', status: 'open', preview: '📎', last_message_at: new Date().toISOString(), contact_unread: 0 };
          const attachments = (r.body.attachment_ids || []).map((id: string) => att(Number(id.slice(4)), 'image'));
          return json(201, { conversation: conv, message: { id: 'm_new', seq: 1, author_type: 'contact', author_name: '', body: r.body.body, client_id: r.body.client_id, created_at: new Date().toISOString(), attachments } });
        }
        return extra.fail ? extra.fail(r) : undefined;
      },
    });
  }

  // Attachment copy follows the page language (en / id / pt), like the contact card.
  beforeEach(() => void (document.documentElement.lang = 'id'));
  afterEach(() => void document.documentElement.removeAttribute('lang'));

  const pasteImage = (ta: HTMLElement, file: File) => {
    const e = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'clipboardData', { value: { items: [{ kind: 'file', type: file.type, getAsFile: () => file }], files: [file] } });
    ta.dispatchEvent(e);
    return e;
  };

  it('hides the paperclip when the app has no attachment limits', async () => {
    const b = fakeBackend();
    const { $, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    expect($('.clip').hidden).toBe(true);
  });

  it('pastes a screenshot, shows its progress chip and sends it without text', async () => {
    const b = withUploads();
    const { $, $$, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    expect($('.clip').hidden).toBe(false);
    expect($('.clip').getAttribute('aria-label')).toBe('Lampirkan file');
    expect(($('input[type=file]') as HTMLInputElement).accept).toBe(LIMITS.accept);
    const ta = $('textarea') as HTMLTextAreaElement;
    expect($('.composer button[type=submit]').getAttribute('aria-disabled')).toBe('true');
    const e = pasteImage(ta, new File([new Uint8Array(4)], 'image.png', { type: 'image/png' }));
    expect(e.defaultPrevented).toBe(true);
    expect($$('.chip')).toHaveLength(1);
    expect($('.chip .fn').textContent).toMatch(/^screenshot-\d+\.png$/);
    await until(() => !!$('.chip.done'));
    expect($('.composer button[type=submit]').getAttribute('aria-disabled')).toBe('false');
    const up = b.calls.find((r) => r.path.startsWith('/v1/widget/attachments'))!;
    expect(up.headers['content-type']).toBe('application/octet-stream');

    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect($$('.chip')).toHaveLength(0);
    await until(() => !!$('[data-k="m:m_new"]'));
    const post = b.calls.find((r) => r.method === 'POST' && r.path === '/v1/widget/conversations')!;
    expect(post.body.body).toBe('');
    expect(post.body.attachment_ids).toEqual(['att_1']);
    const sent = $('[data-k="m:m_new"]');
    expect(sent.querySelector('.bubble')).toBeNull(); // attachment only: no empty bubble
    expect(sent.querySelector('.thumb img')!.getAttribute('src')).toBe('https://crm.test/v1/files/att_1?exp=1&sig=s');
  });

  it('send waits for an upload still in flight', async () => {
    let release: (r: Response) => void = () => {};
    const b = withUploads({}, () => new Promise<Response>((r) => (release = r)) as unknown as Response);
    const { $, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    const ta = $('textarea') as HTMLTextAreaElement;
    pasteImage(ta, new File([new Uint8Array(4)], 'shot.png', { type: 'image/png' }));
    ta.value = 'lihat ini';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect($('.msg.me .meta').textContent).toBe('Mengirim…');
    expect($('.msg.me .file .fn').textContent).toBe('shot.png'); // placeholder card while uploading
    await new Promise((r) => setTimeout(r, 30));
    expect(b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/conversations')).toBe(false);
    release(json(201, { attachment: att(7, 'image') }));
    await until(() => b.calls.some((r) => r.method === 'POST' && r.path === '/v1/widget/conversations'));
    const post = b.calls.find((r) => r.method === 'POST' && r.path === '/v1/widget/conversations')!;
    expect(post.body).toMatchObject({ body: 'lihat ini', attachment_ids: ['att_7'] });
  });

  it('checks limits before uploading and shows server errors in the visitor language', async () => {
    const b = withUploads({}, () => json(415, { error: 'unsupported_type', message: 'no' }));
    document.documentElement.lang = 'en';
    const { $, $$, host, w } = mount(b, { locale: 'en' });
    await until(() => !host.hidden);
    w.open();
    const input = $('input[type=file]') as HTMLInputElement;
    const pick = (files: any[]) => {
      Object.defineProperty(input, 'files', { value: files, configurable: true });
      input.dispatchEvent(new Event('change'));
    };
    pick([{ name: 'big.png', type: 'image/png', size: 10e6 + 1 }]);
    expect($('.aerr').textContent).toBe('big.png: File is too large (max 10 MB).');
    pick([{ name: 'page.html', type: 'text/html', size: 10 }]);
    expect($('.aerr').textContent).toBe('page.html: This file type is not supported.');
    expect(b.calls.some((r) => r.path.startsWith('/v1/widget/attachments'))).toBe(false);

    pick([new File(['%PDF'], 'fake.pdf', { type: 'application/pdf' })]);
    await until(() => !!$('.chip.bad'));
    expect($('.chip .ce').textContent).toContain('This file type is not supported.');
    expect($('.chip .ce .link').textContent).toBe('Retry');
    ($('.chip .x') as HTMLButtonElement).click();
    expect($$('.chip')).toHaveLength(0);

    const six = Array.from({ length: 6 }, (_, i) => new File(['x'], 'n' + i + '.txt', { type: 'text/plain' }));
    pick(six);
    expect($$('.chip')).toHaveLength(5);
    expect($('.aerr').textContent).toBe('You can attach up to 5 files per message.');
  });

  it('accepts files dropped on the panel with a drop overlay', async () => {
    const b = withUploads();
    const { $, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    const file = new File(['%PDF-1.4'], 'laporan.pdf', { type: 'application/pdf' });
    const drag = (type: string) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'dataTransfer', { value: { types: ['Files'], files: [file], items: [{ kind: 'file', type: file.type, getAsFile: () => file }] } });
      $('.panel').dispatchEvent(e);
      return e;
    };
    expect(drag('dragenter').defaultPrevented).toBe(true);
    expect($('.drop').hidden).toBe(false);
    expect($('.drop').textContent).toBe('Lepaskan file di sini untuk melampirkan');
    drag('drop');
    expect($('.drop').hidden).toBe(true);
    await until(() => b.calls.some((r) => r.path === '/v1/widget/attachments?name=laporan.pdf'));
  });

  it('renders image thumbnails with a lightbox, video players and file cards', async () => {
    const m = (id: string, seq: number, body: string, attachments: any[]) => ({ ...msg(id, seq, 'agent', body), attachments });
    const b = fakeBackend({
      convs: [{ id: 'cv_1', status: 'open', preview: 'x', last_message_at: '2026-12-05T10:00:00Z', contact_unread: 0 }],
      messages: {
        cv_1: [
          m('m1', 1, '', [att(1, 'image', { name: 'layar.png', thumb_url: 'https://crm.test/v1/files/att_1/thumb?exp=1&sig=t', width: 800, height: 600 })]),
          m('m2', 2, 'videonya', [att(2, 'video', { name: 'rekaman.mp4' })]),
          m('m3', 3, '', [att(3, 'file', { name: 'invoice.pdf', size: 1_250_000 }), att(4, 'file', { name: 'bad', url: 'javascript:alert(1)' })]),
        ],
      },
    });
    document.documentElement.lang = 'en';
    const { $, $$, host, root, w } = mount(b, { locale: 'en' });
    await until(() => !host.hidden);
    w.open();
    await until(() => $$('.msg').length === 4);
    expect($('[data-k="m:m1"] .bubble')).toBeNull();
    const img = $('[data-k="m:m1"] .thumb img');
    expect(img.getAttribute('src')).toBe('https://crm.test/v1/files/att_1/thumb?exp=1&sig=t');
    expect(img.getAttribute('alt')).toBe('layar.png');
    const vid = $('[data-k="m:m2"] video');
    expect(vid.getAttribute('src')).toBe('https://crm.test/v1/files/att_2?exp=1&sig=s');
    expect(vid.hasAttribute('controls')).toBe(true);
    expect(vid.getAttribute('preload')).toBe('metadata');
    expect($('[data-k="m:m2"] .bubble').textContent).toBe('videonya');
    const cards = $$('[data-k="m:m3"] .file');
    expect(cards[0].tagName).toBe('A');
    expect(cards[0].getAttribute('href')).toBe('https://crm.test/v1/files/att_3?exp=1&sig=s');
    expect(cards[0].getAttribute('target')).toBe('_blank');
    expect(cards[0].getAttribute('rel')).toBe('noopener noreferrer');
    expect(cards[0].querySelector('.fs')!.textContent).toBe('1.3 MB');
    expect(cards[1].tagName).toBe('SPAN'); // unsafe URL is never used

    const thumb = $('[data-k="m:m1"] .thumb') as HTMLButtonElement;
    expect(thumb.getAttribute('aria-label')).toBe('Open image: layar.png');
    thumb.click();
    const lb = $('.lb');
    expect(lb.hidden).toBe(false);
    expect(lb.querySelector('img')!.getAttribute('src')).toBe('https://crm.test/v1/files/att_1?exp=1&sig=s');
    expect(root.activeElement).toBe(lb.querySelector('button'));
    lb.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(lb.hidden).toBe(true);
    expect(w.isOpen()).toBe(true); // Esc closed the lightbox, not the widget
    expect(root.activeElement).toBe(thumb);
  });

  it('refetches the messages once when a signed image URL has expired', async () => {
    const b = fakeBackend({
      convs: [{ id: 'cv_1', status: 'open', preview: 'x', last_message_at: '2026-12-05T10:00:00Z', contact_unread: 0 }],
      messages: { cv_1: [{ ...msg('m1', 1, 'agent', ''), attachments: [att(1, 'image')] }] },
    });
    const { $, $$, host, w } = mount(b);
    await until(() => !host.hidden);
    w.open();
    await until(() => !!$('.thumb img'));
    const gets = () => b.calls.filter((r) => r.method === 'GET' && r.path.startsWith('/v1/widget/conversations/cv_1/messages')).length;
    const before = gets();
    $('.thumb img').dispatchEvent(new Event('error'));
    await until(() => gets() === before + 1);
    expect(b.calls.filter((r) => r.path.startsWith('/v1/widget/conversations/cv_1/messages')).pop()!.path).toContain('limit=200');
    await until(() => $$('.thumb img').length === 1);
    $('.thumb img').dispatchEvent(new Event('error'));
    await new Promise((r) => setTimeout(r, 30));
    expect(gets()).toBe(before + 1); // only once per attachment
  });
});
