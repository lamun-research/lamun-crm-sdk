import { createClient, type ClientOptions, type IdentifyInput, type LamunClient } from '../client';
import { LamunError } from '../errors';
import type { StorageLike } from '../storage';
import type { Conversation, Message, SessionInfo, StreamEvent } from '../types';
import { ICONS, append, h, icon, linkify } from './dom';
import { strings, type Locale } from './i18n';
import { CSS as STYLES } from './styles';

export type { Locale };

export interface WidgetOptions {
  /** Publishable key (`pk_live_…`). Required unless `client` is given. */
  appKey?: string;
  baseUrl?: string;
  storage?: StorageLike;
  /** Reuse an existing headless client (e.g. one you also use for track()). */
  client?: LamunClient;
  /** UI language. Default `id` (Bahasa Indonesia). */
  locale?: Locale;
  /** Where the host element is appended. Default `document.body`. */
  container?: HTMLElement;
  /** Open the panel right after mounting. */
  open?: boolean;
  /** Extra headless-client options (e.g. a custom fetch) when `client` is not given. */
  clientOptions?: Partial<ClientOptions>;
  /** Shadow root mode. Default `closed`; `open` is meant for tests. */
  shadow?: ShadowRootMode;
  /** Called whenever the unread count changes. */
  onUnreadChange?: (count: number) => void;
}

export interface WidgetHandle {
  readonly client: LamunClient;
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
  identify(user: IdentifyInput): Promise<SessionInfo>;
  track(name: string, properties?: Record<string, unknown>): Promise<void>;
  unreadCount(): number;
  /** Removes the widget and stops realtime. Pass `{ logout: true }` on user sign-out. */
  shutdown(opts?: { logout?: boolean }): void;
}

interface Pending {
  k: string; // client_id
  body: string;
  conv: string | null; // null = conversation not created yet
  failed?: boolean;
}

const HEX = /^#[0-9a-f]{6}$/i;

/** Readable text colour (black/white) on top of `hex`. */
function fgFor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  const L = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  return L > 0.4 ? '#111827' : '#ffffff';
}

const mid = (m: Message) => m.id;

/** Mounts the Lamun CRM chat widget (launcher bubble + panel) inside a Shadow DOM. */
export function mountWidget(opts: WidgetOptions): WidgetHandle {
  const client = opts.client || createClient({
      ...opts.clientOptions,
      appKey: opts.appKey as string,
      ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : null),
      ...(opts.storage ? { storage: opts.storage } : null),
    });
  const t = strings(opts.locale);
  const lang = opts.locale === 'en' ? 'en' : 'id-ID';
  const timeFmt = new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' });
  const dayFmt = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short' });
  const when = (iso: string) => {
    const d = new Date(iso);
    if (isNaN(+d)) return '';
    return (d.toDateString() === new Date().toDateString() ? timeFmt : dayFmt).format(d);
  };

  // ---- state
  let info: SessionInfo | null = null;
  let convs: Conversation[] = [];
  const msgs = new Map<string, Message[]>();
  let pend: Pending[] = [];
  let view: 'list' | 'thread' = 'list';
  let cur: string | null = null;
  let opened = false;
  let dead = false;
  let unsub: (() => void) | null = null;
  let askDismissed = false;
  let emailNote = '';
  let lastUnread = -1;
  let sendChain: Promise<unknown> = Promise.resolve();

  // ---- DOM
  const host = h('div', { 'data-lamun-crm': '', lang: opts.locale === 'en' ? 'en' : 'id' });
  host.hidden = true; // until the session tells us the colours/position
  const root = host.attachShadow({ mode: opts.shadow || 'closed' });
  const badge = h('span', { class: 'badge', hidden: true, 'aria-hidden': 'true' });
  const launcher = h(
    'button',
    { class: 'launcher', type: 'button', 'aria-label': t.open, 'aria-expanded': 'false', 'aria-controls': 'lc-panel', 'aria-haspopup': 'dialog', onclick: () => toggle() },
    icon(ICONS.chat),
    badge,
  );
  const title = h('h2', { id: 'lc-title' }, t.title);
  const sub = h('p', null, t.greeting);
  const back = h('button', { class: 'icon', type: 'button', 'aria-label': t.back, onclick: () => showList() }, icon(ICONS.back));
  const closeBtn = h('button', { class: 'icon', type: 'button', 'aria-label': t.close, onclick: () => close() }, icon(ICONS.close));
  const body = h('div', { class: 'body' });
  const panel = h(
    'div',
    { class: 'panel', id: 'lc-panel', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'lc-title', hidden: true },
    h('div', { class: 'head' }, back, h('div', null, title, sub), closeBtn),
    body,
  );
  const live = h('div', { class: 'sr', 'aria-live': 'polite' });
  append(root, [h('style', null, STYLES), panel, launcher, live]);

  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  });

  // Thread view elements are created once and kept, so role=log only announces additions.
  const log = h('div', { class: 'log', role: 'log', 'aria-live': 'polite', 'aria-relevant': 'additions', tabindex: '0', 'aria-label': t.title });
  const ask = h('form', { class: 'ask', novalidate: true });
  const textarea = h('textarea', { rows: '1', 'aria-label': t.input, placeholder: t.placeholder, maxlength: '10000' });
  const composer = h(
    'form',
    { class: 'composer' },
    textarea,
    h('button', { class: 'icon', type: 'submit', 'aria-label': t.send }, icon(ICONS.send)),
  );
  const thread = [log, ask, composer];
  const grow = () => {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
  };
  textarea.addEventListener('input', grow);
  textarea.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  });
  composer.addEventListener('submit', (e) => {
    e.preventDefault();
    submit();
  });
  if (opts.container || document.body) (opts.container || document.body).appendChild(host);

  // ---- helpers
  const settings = () => (info ? info.app.settings || {} : {});
  const visibleThread = () => opened && view === 'thread' && cur && document.visibilityState !== 'hidden';
  const unread = () => convs.reduce((n, c) => n + (visibleThread() && c.id === cur ? 0 : c.contact_unread || 0), 0);

  function applySettings() {
    const s = settings();
    const color = typeof s.color === 'string' && HEX.test(s.color) ? s.color : '#0f766e';
    host.style.setProperty('--c', color);
    host.style.setProperty('--fg', fgFor(color));
    host.setAttribute('data-pos', s.position === 'left' ? 'left' : 'right');
    title.textContent = (s.team_name as string) || (info && info.app.name) || t.title;
    sub.textContent = (s.greeting as string) || t.greeting;
    textarea.placeholder = (s.input_placeholder as string) || t.placeholder;
  }

  function updateBadge() {
    const n = unread();
    badge.hidden = n === 0;
    badge.textContent = n > 9 ? '9+' : String(n);
    launcher.setAttribute('aria-label', n ? `${t.open}, ${n} ${t.unread}` : t.open);
    if (n !== lastUnread) {
      lastUnread = n;
      if (opts.onUnreadChange) opts.onUnreadChange(n);
    }
  }

  function upsertConv(c: Conversation) {
    convs = [c, ...convs.filter((x) => x.id !== c.id)].sort((a, b) => (a.last_message_at < b.last_message_at ? 1 : -1));
  }

  function mergeMessages(id: string, list: Message[]) {
    const have = msgs.get(id) || [];
    const ids = new Set(have.map(mid));
    const added = list.filter((m) => !ids.has(m.id));
    const all = have.concat(added).sort((a, b) => a.seq - b.seq);
    msgs.set(id, all);
    const cids = new Set(all.map((m) => m.client_id).filter(Boolean));
    pend = pend.filter((p) => !cids.has(p.k));
    return added;
  }

  // ---- rendering
  function render() {
    if (dead) return;
    updateBadge();
    back.hidden = view === 'list' || convs.length === 0;
    if (view === 'list') renderList();
    else renderThread();
  }

  function renderList() {
    const focused = root.activeElement as HTMLElement | null;
    const focusKey = focused && focused.getAttribute('data-id');
    const ul = h('ul', { class: 'list', 'aria-label': t.list });
    for (const c of convs) {
      const n = c.contact_unread || 0;
      ul.appendChild(
        h(
          'li',
          { class: n ? 'unread' : '' },
          h(
            'button',
            { type: 'button', 'data-id': c.id, onclick: () => showThread(c.id) },
            n ? h('span', { class: 'dot', 'aria-label': `${n} ${t.unread}` }) : null,
            h('span', { class: 'pv' }, c.preview || '…'),
            c.status === 'closed' ? h('span', { class: 'tag' }, t.closed) : null,
            h('span', { class: 'meta' }, when(c.last_message_at)),
          ),
        ),
      );
    }
    body.replaceChildren(h('button', { class: 'primary', type: 'button', onclick: () => showThread(null) }, t.start), convs.length ? ul : h('p', { class: 'note' }, t.empty));
    if (focusKey) ul.querySelectorAll('button').forEach((b) => b.getAttribute('data-id') === focusKey && b.focus());
  }

  const els = new Map<string, HTMLElement>();

  function messageEl(key: string, mine: boolean, who: string, text: string) {
    const el = h('div', { class: 'msg' + (mine ? ' me' : ''), 'data-k': key });
    if (!mine) el.appendChild(h('div', { class: 'who' }, who));
    el.appendChild(h('div', { class: 'bubble' }, linkify(text)));
    el.appendChild(h('div', { class: 'meta' }));
    return el;
  }

  function renderThread() {
    if (body.firstChild !== log) body.replaceChildren(...thread);
    const s = settings();
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    const items: [string, () => HTMLElement, (el: HTMLElement) => void][] = [];
    const team = (s.team_name as string) || (info && info.app.name) || t.title;
    items.push(['greet', () => messageEl('greet', false, team, (s.greeting as string) || t.greeting), () => {}]);
    for (const m of (cur && msgs.get(cur)) || []) {
      const mine = m.author_type === 'contact';
      items.push([
        'm:' + m.id,
        () => messageEl('m:' + m.id, mine, m.author_name || team, m.body),
        (el) => {
          (el.lastChild as HTMLElement).textContent = when(m.created_at);
          el.classList.remove('failed');
        },
      ]);
    }
    for (const p of pend.filter((p) => p.conv === cur)) {
      items.push([
        'p:' + p.k,
        () => messageEl('p:' + p.k, true, t.you, p.body),
        (el) => {
          const meta = el.lastChild as HTMLElement;
          el.classList.toggle('failed', !!p.failed);
          meta.replaceChildren(
            ...(p.failed
              ? [t.failed + ' ', h('button', { class: 'link', type: 'button', onclick: () => queueSend(p) }, t.retry)]
              : [t.sending]),
          );
        },
      ]);
    }
    // keyed reconcile: reuse nodes, insert new ones in place (only those get announced)
    const keep = new Set(items.map((i) => i[0]));
    for (const [k, el] of els) if (!keep.has(k)) (el.remove(), els.delete(k));
    let prev: Element | null = null;
    for (const [k, make, update] of items) {
      let el = els.get(k);
      if (!el) els.set(k, (el = make()));
      update(el);
      const want: ChildNode | null = prev ? prev.nextSibling : log.firstChild;
      if (want !== el) log.insertBefore(el, want);
      prev = el;
    }
    renderAsk();
    if (atBottom || pend.some((p) => p.conv === cur)) log.scrollTop = log.scrollHeight;
  }

  function renderAsk() {
    const s = settings();
    const c = info && info.contact;
    const wrote = pend.length > 0 || ((cur && msgs.get(cur)) || []).some((m) => m.author_type === 'contact');
    const need = !!(s.ask_email && c && !c.email && !c.verified && !askDismissed && wrote);
    ask.hidden = !need && !emailNote;
    if (emailNote) {
      ask.replaceChildren(h('p', { role: 'status' }, emailNote));
      return;
    }
    if (!need || ask.firstChild) return;
    const input = h('input', { type: 'email', name: 'email', autocomplete: 'email', required: true, 'aria-label': t.email, placeholder: 'nama@email.com' });
    const err = h('p', { class: 'err', role: 'alert', hidden: true });
    ask.replaceChildren(
      h('p', null, t.emailAsk),
      h('div', { class: 'row' }, input, h('button', { type: 'submit' }, t.save)),
      err,
      h('button', { class: 'link', type: 'button', onclick: () => ((askDismissed = true), ask.replaceChildren(), renderAsk()) }, t.later),
    );
    ask.onsubmit = async (e) => {
      e.preventDefault();
      const v = input.value.trim();
      const bad = () => ((err.hidden = false), (err.textContent = t.emailInvalid), input.setAttribute('aria-invalid', 'true'), input.focus());
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return bad();
      try {
        const contact = await client.updateContact({ email: v });
        if (info) info = { ...info, contact };
        emailNote = `${t.emailSaved} ${contact.email || v}.`;
        renderAsk();
        textarea.focus();
      } catch (e2) {
        if (e2 instanceof LamunError && e2.status === 400) bad();
        else ((err.hidden = false), (err.textContent = t.error));
      }
    };
  }

  // ---- data
  let listTimer: ReturnType<typeof setTimeout> | undefined;
  async function refreshList() {
    try {
      convs = await client.conversations();
      render();
    } catch {
      /* keep what we have; next event retries */
    }
  }
  const refreshListSoon = () => {
    clearTimeout(listTimer);
    listTimer = setTimeout(refreshList, 250);
  };

  const loading = new Set<string>();
  const again = new Set<string>();
  async function loadNew(id: string) {
    if (loading.has(id)) return void again.add(id);
    loading.add(id);
    try {
      const have = msgs.get(id);
      const after = have && have.length ? have[have.length - 1].seq : undefined;
      const added = mergeMessages(id, await client.messages(id, after ? { after } : {}));
      const incoming = added.filter((m) => m.author_type !== 'contact');
      if (incoming.length && !(opened && cur === id)) {
        live.textContent = `${t.newFrom} ${incoming[incoming.length - 1].author_name}`;
      }
      if (cur === id) render();
      if (visibleThread() && cur === id) markRead(id);
    } catch {
      /* retried on next event / resync */
    } finally {
      loading.delete(id);
      if (again.delete(id)) void loadNew(id);
    }
  }

  function markRead(id: string) {
    const c = convs.find((x) => x.id === id);
    if (c && !c.contact_unread) return;
    if (c) c.contact_unread = 0;
    updateBadge();
    client.markRead(id).catch(() => {});
  }

  function onEvent(ev: StreamEvent) {
    if (ev.type === 'ready' && !ev.reconnected) return;
    const id = ev.data && ev.data.conversation_id;
    if (ev.type === 'ready' || ev.type === 'resync') {
      void refreshList();
      if (cur) void loadNew(cur);
      return;
    }
    refreshListSoon();
    if (id && ev.type === 'message.created' && (cur === id || msgs.has(id))) void loadNew(id);
  }

  // ---- sending
  function submit() {
    const text = textarea.value.trim();
    if (!text) return;
    textarea.value = '';
    grow();
    const p: Pending = { k: client.newClientId(), body: text, conv: cur };
    pend.push(p);
    queueSend(p);
  }

  function queueSend(p: Pending) {
    p.failed = false;
    render();
    sendChain = sendChain.then(() => sendOne(p));
  }

  async function sendOne(p: Pending) {
    try {
      if (p.conv === null) {
        const r = await client.startConversation(p.body, { clientId: p.k });
        const id = r.conversation.id;
        upsertConv(r.conversation);
        for (const q of pend) if (q.conv === null && q !== p) q.conv = id;
        if (cur === null && view === 'thread') cur = id;
        p.conv = id;
        mergeMessages(id, [r.message]);
      } else {
        const m = await client.send(p.conv, p.body, { clientId: p.k });
        mergeMessages(p.conv, [m]);
        refreshListSoon();
      }
    } catch {
      p.failed = true;
    }
    render();
  }

  // ---- navigation
  function showList() {
    view = 'list';
    cur = null;
    render();
    const first = body.querySelector<HTMLElement>('button');
    if (first) first.focus();
  }

  function showThread(id: string | null) {
    view = 'thread';
    cur = id;
    emailNote = '';
    render();
    if (id) {
      void loadNew(id);
      markRead(id);
    }
    textarea.focus();
  }

  function open() {
    if (dead || opened) return;
    opened = true;
    panel.hidden = false;
    host.setAttribute('data-open', '');
    launcher.setAttribute('aria-expanded', 'true');
    if (view === 'thread' || convs.length === 0) showThread(view === 'thread' ? cur : null);
    else showList();
  }

  function close() {
    if (!opened) return;
    const hadFocus = root.activeElement != null;
    opened = false;
    panel.hidden = true;
    host.removeAttribute('data-open');
    launcher.setAttribute('aria-expanded', 'false');
    updateBadge();
    if (hadFocus) launcher.focus();
  }

  function toggle() {
    if (opened) close();
    else open();
  }

  const onVisible = () => {
    if (visibleThread() && cur) markRead(cur);
  };
  document.addEventListener('visibilitychange', onVisible);

  // ---- boot
  let booting = false;
  let booted = false;
  async function boot() {
    if (booting || booted) return;
    booting = true;
    try {
      info = await client.session();
    } catch (e) {
      // identity_required: stay hidden until identify() succeeds.
      if (!(e instanceof LamunError && e.code === 'identity_required') && typeof console !== 'undefined') console.warn('[Lamun CRM]', e);
      return;
    } finally {
      booting = false;
    }
    if (dead) return;
    booted = true;
    applySettings();
    host.hidden = false;
    await refreshList();
    if (!unsub && !dead) unsub = client.subscribe(onEvent);
    if (opts.open) open();
  }

  const offSession = client.onSession((s) => {
    if (!s || dead) return;
    if (!booted) return void boot();
    const changed = !info || info.contact.id !== s.contact.id;
    info = s;
    applySettings();
    if (changed) {
      // a different person (identify/logout): drop what the previous one saw
      convs = [];
      msgs.clear();
      els.forEach((el) => el.remove());
      els.clear();
      pend = [];
      cur = null;
      view = 'list';
      askDismissed = false;
      emailNote = '';
      ask.replaceChildren();
      void refreshList().then(() => {
        if (opened) {
          if (convs.length) showList();
          else showThread(null);
        }
      });
    }
  });

  void boot();

  return {
    client,
    open,
    close,
    toggle,
    isOpen: () => opened,
    identify: (u) => client.identify(u),
    track: (n, p) => client.track(n, p),
    unreadCount: unread,
    shutdown(o = {}) {
      if (dead) return;
      dead = true;
      clearTimeout(listTimer);
      if (unsub) unsub();
      offSession();
      document.removeEventListener('visibilitychange', onVisible);
      host.remove();
      if (o.logout) client.logout();
    },
  };
}
