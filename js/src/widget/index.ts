import { createClient, type ClientOptions, type IdentifyInput, type LamunClient } from '../client';
import { LamunError } from '../errors';
import { defaultStorage, safe, type StorageLike } from '../storage';
import type { Attachment, AttachmentLimits, Conversation, Message, PrechatField, SessionInfo, StreamEvent, WidgetContact } from '../types';
import { CLIP, attsEl, checkFile, filesOf, guessKind, safeUrl, uploadError, type Kind } from './attach';
import { ICONS, append, h, icon, linkify } from './dom';
import { attStrings, cardStrings, strings, type Locale } from './i18n';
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
  /**
   * `launcher` (default): round button + floating panel. `page`: the panel fills the viewport,
   * is always open and has no launcher (hosted chat page, app web views).
   */
  mode?: 'launcher' | 'page';
  /** Page mode: shows a close button that calls this (e.g. to tell the host app to close the web view). */
  onClose?: () => void;
  /** Called once the first session has loaded and the widget is visible. */
  onReady?: () => void;
}

export interface WidgetHandle {
  readonly client: LamunClient;
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
  identify(user: IdentifyInput): Promise<SessionInfo>;
  /** Name/email/phone of an anonymous visitor (e.g. from your own form). Rejects for verified users. */
  setContact(fields: { name?: string; email?: string; phone?: string }): Promise<WidgetContact>;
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
  ups?: Up[]; // attachments of this message (uploading or done)
}

/** One file picked / pasted / dropped for the next message. */
interface Up {
  k: string;
  file: Blob;
  name: string;
  kind: Kind;
  progress: number; // 0..1
  att?: Attachment;
  err?: string;
  ctrl?: AbortController;
  p?: Promise<unknown>;
}

const HEX = /^#[0-9a-f]{6}$/i;

/** Readable text colour on top of `hex`: white or near-black, whichever has more contrast (WCAG). */
export function fgFor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  const L = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2] + 0.05;
  return 1.05 / L >= L / 0.0589 ? '#ffffff' : '#111827'; // 0.0589 = luminance of #111827 + 0.05
}

const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v : d);
const txt = (v: unknown, d: string) => (typeof v === 'string' && v) || d;
/** Only absolute https URLs are used as image sources. */
const httpsUrl = (v: unknown) => (typeof v === 'string' && /^https:\/\/[^\s"'<>\\]+$/i.test(v) ? v : '');

const mid = (m: Message) => m.id;

type PreKey = 'name' | 'email' | 'phone';
const PRE_KEYS: PreKey[] = ['name', 'email', 'phone'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[0-9+()\-. ]{3,40}$/; // same rule as the server

/** Enabled pre-chat fields from the app settings, in display order. */
export function prechatFields(settings: Record<string, unknown>): [PreKey, PrechatField][] {
  const p = settings.prechat as Record<string, unknown> | undefined;
  if (!p || typeof p !== 'object') return [];
  const out: [PreKey, PrechatField][] = [];
  for (const k of PRE_KEYS) if (p[k] === 'optional' || p[k] === 'required') out.push([k, p[k] as PrechatField]);
  return out;
}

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
  let cardNote = ''; // thanks line after the contact card was sent (this panel session only)
  const cardHidden = new Set<string>(); // contacts whose card was skipped here (before the server confirms)
  let lastUnread = -1;
  let sendChain: Promise<unknown> = Promise.resolve();
  const page = opts.mode === 'page';
  let quiet = false; // no auto-focus (initial open in page mode)
  let appAt = 0; // last time the public app object was read
  let appTimer: ReturnType<typeof setInterval> | undefined;
  let badLogo = '';
  const kv = safe(opts.storage || defaultStorage());
  const preDoneKey = (id: string) => 'lamun_crm_prechat:' + id;
  let preSig = ''; // fields + contact the current form was built for

  // ---- DOM
  const host = h('div', { 'data-lamun-crm': '', lang: opts.locale === 'en' ? 'en' : 'id' });
  host.hidden = true; // until the session tells us the colours/position
  if (page) host.setAttribute('data-mode', 'page');
  const root = host.attachShadow({ mode: opts.shadow || 'closed' });
  const badge = h('span', { class: 'badge', hidden: true, 'aria-hidden': 'true' });
  // Logo (header + launcher). Decorative: the title / launcher label carry the name.
  const logos = [0, 0].map(() => h('img', { class: 'logo', alt: '', referrerpolicy: 'no-referrer', hidden: true, onerror: () => ((badLogo = logoSrc), showLogo('')) }));
  let logoSrc = '';
  const chatIcon = icon(ICONS.chat);
  const launcher = h(
    'button',
    { class: 'launcher', type: 'button', 'aria-label': t.open, 'aria-expanded': 'false', 'aria-controls': 'lc-panel', 'aria-haspopup': 'dialog', onclick: () => toggle() },
    chatIcon,
    logos[1],
    badge,
  );
  const label = h('button', { class: 'label', type: 'button', tabindex: '-1', 'aria-hidden': 'true', hidden: true, onclick: () => toggle() });
  const title = h('h2', { id: 'lc-title' }, t.title);
  const sdot = h('span', { class: 'sdot' });
  const stext = h('span');
  const back = h('button', { class: 'icon', type: 'button', 'aria-label': t.back, onclick: () => showList() }, icon(ICONS.back));
  const closeBtn = h('button', { class: 'icon', type: 'button', 'aria-label': t.close, hidden: page && !opts.onClose, onclick: () => close() }, icon(ICONS.close));
  const body = h('div', { class: 'body' });
  const dropzone = h('div', { class: 'drop', hidden: true, 'aria-hidden': 'true' });
  const lbClose = h('button', { class: 'icon', type: 'button' }, icon(ICONS.close));
  const lightbox = h('div', { class: 'lb', role: 'dialog', 'aria-modal': 'true', hidden: true }, lbClose);
  const panel = h(
    'div',
    { class: 'panel', id: 'lc-panel', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'lc-title', hidden: true },
    h('div', { class: 'head' }, back, logos[0], h('div', null, title, h('p', { class: 'status' }, sdot, stext)), closeBtn),
    body,
    dropzone,
    lightbox,
  );
  const live = h('div', { class: 'sr', 'aria-live': 'polite' });
  append(root, [h('style', null, STYLES), panel, h('div', { class: 'dock' }, label, launcher), live]);

  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  });

  // Thread view elements are created once and kept, so role=log only announces additions.
  const log = h('div', { class: 'log', role: 'log', 'aria-live': 'polite', 'aria-relevant': 'additions', tabindex: '0', 'aria-label': t.title });
  const textarea = h('textarea', { rows: '1', 'aria-label': t.input, placeholder: t.placeholder, maxlength: '10000' });
  const as = () => attStrings(typeof client.visitorLocale === 'function' ? client.visitorLocale() : undefined, opts.locale);
  const sendBtn = h('button', { class: 'icon', type: 'submit', 'aria-label': t.send }, icon(ICONS.send));
  const fileInput = h('input', { type: 'file', multiple: true, hidden: true, tabindex: '-1', 'aria-hidden': 'true' }) as HTMLInputElement;
  const attachBtn = h('button', { class: 'clip', type: 'button', hidden: true, onclick: () => fileInput.click() }, icon(CLIP));
  const chips = h('div', { class: 'ups', hidden: true });
  const aerr = h('p', { class: 'err aerr', role: 'alert', hidden: true });
  const composer = h('form', { class: 'composer' }, chips, aerr, attachBtn, textarea, sendBtn, fileInput);
  const pre = h('form', { class: 'pre', novalidate: true });

  const grow = () => {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
  };
  textarea.addEventListener('input', () => (grow(), syncSend()));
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

  // ---- attachments
  let ups: Up[] = [];
  let upSeq = 0;
  const limits = (): AttachmentLimits | null => (info && info.app.attachments) || null;
  /** Files can be added: the app accepts them and the composer is on screen. */
  const canAttach = () => !!limits() && opened && view === 'thread' && body.contains(composer);

  function syncSend() {
    const ok = !!textarea.value.trim() || ups.some((u) => u.att);
    sendBtn.setAttribute('aria-disabled', ok ? 'false' : 'true');
  }

  function showAttErr(msg: string) {
    aerr.textContent = msg;
    aerr.hidden = !msg;
  }

  function paintChips() {
    const s = as();
    chips.hidden = !ups.length;
    chips.replaceChildren(
      ...ups.map((u) => {
        const bar = h('span', { class: 'bar' });
        bar.style.width = Math.round((u.att ? 1 : u.progress) * 100) + '%';
        return h(
          'div',
          { class: 'chip' + (u.err ? ' bad' : u.att ? ' done' : ''), 'data-up': u.k },
          h('span', { class: 'fn' }, u.name),
          u.err
            ? h('span', { class: 'ce', role: 'alert' }, u.err, ' ', h('button', { class: 'link', type: 'button', onclick: () => startUpload(u) }, s.retry))
            : !u.att && h('span', { class: 'prog', role: 'progressbar', 'aria-label': s.uploading, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(u.progress * 100)) }, bar),
          h('button', { class: 'x', type: 'button', 'aria-label': s.remove + ': ' + u.name, onclick: () => removeUp(u) }, icon(ICONS.close)),
        );
      }),
    );
    syncSend();
  }

  function startUpload(u: Up) {
    u.err = '';
    u.progress = 0;
    u.ctrl = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    const ctrl = u.ctrl;
    u.p = client
      .uploadAttachment(u.file, u.name, {
        signal: ctrl && ctrl.signal,
        onProgress: (l, tt) => {
          u.progress = tt ? Math.min(1, l / tt) : 0;
          const bar = chips.querySelector('[data-up="' + u.k + '"] .bar') as HTMLElement | null;
          if (bar) bar.style.width = Math.round(u.progress * 100) + '%';
        },
      })
      .then(
        (a) => {
          u.att = a;
        },
        (e) => {
          if (ctrl && ctrl.signal.aborted) return;
          u.err = uploadError(e, as(), limits(), u.kind);
        },
      )
      .then(() => {
        if (dead) return;
        paintChips();
        render();
      });
    paintChips();
  }

  function removeUp(u: Up) {
    if (u.ctrl && !u.att) u.ctrl.abort();
    ups = ups.filter((x) => x !== u);
    paintChips();
    textarea.focus();
  }

  /** Adds picked / pasted / dropped files: checked against the app's limits, then uploaded. */
  function addFiles(files: (Blob & { name?: string })[]) {
    const l = limits();
    if (!l || !files.length) return;
    const s = as();
    let msg = '';
    for (const f of files) {
      const live = ups.filter((u) => !u.err).length;
      const e = checkFile(f, l, live, s);
      if (e) {
        msg = f.name && live < l.max_files ? f.name + ': ' + e : e;
        continue;
      }
      const kind = guessKind(f);
      // Pasted screenshots arrive as "image.png" (or nameless): give them a recognisable name.
      const shot = kind === 'image' && (!f.name || f.name === 'image.png');
      const name = shot ? 'screenshot-' + new Date().toISOString().slice(0, 19).replace(/\D/g, '') + (/jpeg/.test(f.type) ? '.jpg' : '.png') : f.name || 'file';
      const u: Up = { k: 'u' + ++upSeq, file: f, name, kind, progress: 0 };
      ups.push(u);
      startUpload(u);
    }
    showAttErr(msg);
    paintChips();
  }

  fileInput.addEventListener('change', () => {
    addFiles(Array.from(fileInput.files || []));
    fileInput.value = '';
  });
  textarea.addEventListener('paste', (e) => {
    if (!limits()) return;
    const files = filesOf((e as ClipboardEvent).clipboardData, true);
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  });
  let dragDepth = 0;
  const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0;
  panel.addEventListener('dragenter', (e) => {
    if (!hasFiles(e) || !canAttach()) return;
    e.preventDefault();
    dragDepth++;
    dropzone.textContent = as().drop;
    dropzone.hidden = false;
  });
  panel.addEventListener('dragover', (e) => {
    if (!hasFiles(e) || !canAttach()) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  panel.addEventListener('dragleave', () => {
    if (dragDepth && --dragDepth === 0) dropzone.hidden = true;
  });
  panel.addEventListener('drop', (e) => {
    dragDepth = 0;
    dropzone.hidden = true;
    if (!canAttach()) return;
    e.preventDefault();
    addFiles(filesOf(e.dataTransfer, false));
  });

  // Lightbox for images. Esc / click / the close button close it and focus returns to the thumbnail.
  let lbFrom: HTMLElement | null = null;
  function openImage(a: Attachment, from: HTMLElement) {
    const s = as();
    const src = safeUrl(a.url);
    if (!src) return;
    lbFrom = from;
    lightbox.replaceChildren(lbClose, h('img', { src, alt: a.name, referrerpolicy: 'no-referrer' }));
    lightbox.setAttribute('aria-label', a.name);
    lbClose.setAttribute('aria-label', s.close);
    lightbox.hidden = false;
    lbClose.focus();
  }
  function closeImage() {
    if (lightbox.hidden) return;
    lightbox.hidden = true;
    lightbox.replaceChildren(lbClose);
    if (lbFrom && lbFrom.isConnected) lbFrom.focus();
    lbFrom = null;
  }
  lightbox.addEventListener('click', closeImage);
  lightbox.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeImage();
    } else if (e.key === 'Tab') {
      e.preventDefault(); // focus stays on the close button while open
      lbClose.focus();
    }
  });

  // Signed URLs expire after 1 to 2 hours: a broken image reloads the thread's messages once.
  const broken = new Set<string>();
  const attHandlers = {
    open: openImage,
    broken: (a: Attachment) => {
      if (!cur || broken.has(a.id)) return;
      broken.add(a.id);
      void refreshUrls(cur);
    },
  };
  async function refreshUrls(id: string) {
    try {
      const fresh = await client.messages(id, { limit: 200 });
      const byId = new Map(fresh.map((m) => [m.id, m]));
      msgs.set(id, (msgs.get(id) || []).map((m) => byId.get(m.id) || m));
      if (cur === id) render();
    } catch {
      /* the next load retries */
    }
  }

  /** Keeps the attachments block of a message element in sync (rebuilt when ids/URLs change). */
  function syncAtts(el: HTMLElement, list: Attachment[]) {
    const sig = JSON.stringify(list.map((a) => [a.id, a.name, a.url, a.thumb_url]));
    if (el.getAttribute('data-as') === sig) return;
    el.setAttribute('data-as', sig);
    const old = el.querySelector(':scope > .am');
    if (old) old.remove();
    if (list.length) el.insertBefore(attsEl(list, as(), attHandlers), el.lastChild);
  }

  /** What a pending message shows for its files: uploaded ones as sent, the rest as plain cards. */
  const pendingAtts = (p: Pending): Attachment[] =>
    (p.ups || []).filter((u) => !u.err || u.att).map((u) => u.att || { id: u.k, name: u.name, kind: u.kind, size: u.file.size, content_type: '', url: '' });

  // ---- helpers
  const settings = () => (info ? info.app.settings || {} : {});
  const online = () => !info || info.app.online !== false; // older servers do not send it
  const team = () => txt(settings().team_name, (info && info.app.name) || t.title);
  const away = () => txt(settings().away_message, t.away);

  function showLogo(u: string) {
    if (u === badLogo) u = '';
    logoSrc = u;
    for (const l of logos) {
      l.hidden = !u;
      if (u && l.getAttribute('src') !== u) l.src = u;
    }
    chatIcon.toggleAttribute('hidden', !!u);
  }

  // The label is dropped when it does not fit next to the launcher (small screens).
  const fitLabel = () => {
    label.hidden = !label.textContent || page;
    if (!label.hidden && label.scrollWidth > label.clientWidth + 1) label.hidden = true;
  };
  window.addEventListener('resize', fitLabel);
  const visibleThread = () => opened && view === 'thread' && cur && document.visibilityState !== 'hidden';
  const unread = () => convs.reduce((n, c) => n + (visibleThread() && c.id === cur ? 0 : c.contact_unread || 0), 0);

  function applySettings() {
    const s = settings();
    const color = hex(s.color, '#0f766e');
    const ab = hex(s.agent_bubble_color, '');
    const cb = hex(s.customer_bubble_color, color);
    const vars: [string, string][] = [
      ['--c', color],
      ['--fg', fgFor(color)],
      ['--cb', cb],
      ['--cf', fgFor(cb)],
      ['--ab', ab || '#fff'],
      ['--af', fgFor(ab || '#ffffff')],
      ['--abd', ab || '#e5e7eb'], // default white bubble gets a border
    ];
    for (const [k, v] of vars) host.style.setProperty(k, v);
    host.setAttribute('data-pos', s.position === 'left' ? 'left' : 'right');
    title.textContent = team();
    const on = online();
    sdot.className = 'sdot' + (on ? ' on' : '');
    stext.textContent = on ? txt(s.online_text, t.online) : txt(s.offline_text, t.offline);
    label.textContent = txt(s.launcher_label, '');
    fitLabel();
    showLogo(httpsUrl(info && info.app.logo_url));
    textarea.placeholder = txt(s.input_placeholder, t.placeholder);
    const l = limits();
    const a = as();
    attachBtn.hidden = !l;
    attachBtn.setAttribute('aria-label', a.attach);
    attachBtn.title = a.attach;
    if (l) fileInput.accept = l.accept;
    syncSend();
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

  /** The visitor's open conversation (newest): new messages join it until the team resolves it. */
  const openConv = () => convs.filter((c) => c.status !== 'closed').sort((a, b) => (a.last_message_at < b.last_message_at ? 1 : -1))[0];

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
    body.replaceChildren();
    append(body, [
      h('button', { class: 'primary', type: 'button', onclick: () => showThread(openConv()?.id ?? null) }, openConv() ? t.resume : t.start),
      !online() && h('p', { class: 'note away' }, away()),
      convs.length ? ul : h('p', { class: 'note' }, t.empty),
    ]);
    if (focusKey) ul.querySelectorAll('button').forEach((b) => b.getAttribute('data-id') === focusKey && b.focus());
  }

  const els = new Map<string, HTMLElement>();

  function messageEl(key: string, mine: boolean, who: string, text: string) {
    const el = h('div', { class: 'msg' + (mine ? ' me' : ''), 'data-k': key });
    if (!mine) el.appendChild(h('div', { class: 'who' }, who));
    // A message with only attachments has no text bubble.
    if (text) el.appendChild(h('div', { class: 'bubble' }, linkify(text)));
    el.appendChild(h('div', { class: 'meta' }));
    return el;
  }

  const val = (c: WidgetContact, k: PreKey) => String((c as unknown as Record<string, unknown>)[k] || '').trim();

  /** Anonymous visitor who still has to fill the pre-chat form before writing. */
  function prechatNeeded(): boolean {
    const c = info && info.contact;
    const fields = prechatFields(settings());
    if (!c || c.verified || !fields.length) return false;
    if (fields.some(([k, need]) => need === 'required' && !val(c, k))) return true;
    if (fields.every(([k]) => val(c, k))) return false;
    return kv.getItem(preDoneKey(c.id)) !== '1';
  }

  function renderPre() {
    const c = info && info.contact;
    const fields = prechatFields(settings());
    const sig = JSON.stringify([c && c.id, fields]);
    if (sig === preSig && pre.firstChild) return;
    preSig = sig;
    const label: Record<PreKey, string> = { name: t.preName, email: t.preEmail, phone: t.prePhone };
    const attrs: Record<PreKey, Record<string, string>> = {
      name: { type: 'text', autocomplete: 'name', maxlength: '120' },
      email: { type: 'email', autocomplete: 'email', maxlength: '254', inputmode: 'email' },
      phone: { type: 'tel', autocomplete: 'tel', maxlength: '40', inputmode: 'tel' },
    };
    const inputs = new Map<PreKey, HTMLInputElement>();
    const err = h('p', { class: 'err', role: 'alert', hidden: true });
    const btn = h('button', { type: 'submit' }, t.preStart);
    const rows = fields.map(([k, need]) => {
      const input = h('input', { ...attrs[k], id: 'lc-pre-' + k, name: k, required: need === 'required' }) as HTMLInputElement;
      if (c) input.value = val(c, k);
      inputs.set(k, input);
      return [h('label', { for: 'lc-pre-' + k }, label[k], need === 'optional' ? h('span', null, ` (${t.optional})`) : null), input];
    });
    pre.replaceChildren(h('p', null, t.preIntro), ...rows.flat(), err, btn);
    pre.onsubmit = async (e) => {
      e.preventDefault();
      const show = (msg: string, bad?: HTMLInputElement) => {
        err.hidden = false;
        err.textContent = msg;
        inputs.forEach((i) => i.removeAttribute('aria-invalid'));
        if (bad) (bad.setAttribute('aria-invalid', 'true'), bad.focus());
      };
      const out: { name?: string; email?: string; phone?: string } = {};
      for (const [k, need] of fields) {
        const input = inputs.get(k) as HTMLInputElement;
        const v = input.value.trim();
        if (!v) {
          if (need === 'required') return show(t.preRequired, input);
          continue;
        }
        if (k === 'email' && !EMAIL_RE.test(v)) return show(t.emailInvalid, input);
        if (k === 'phone' && !PHONE_RE.test(v)) return show(t.phoneInvalid, input);
        out[k] = v;
      }
      btn.disabled = true;
      try {
        if (Object.keys(out).length) {
          const contact = await client.updateContact(out);
          if (info) info = { ...info, contact };
        }
        if (info) kv.setItem(preDoneKey(info.contact.id), '1');
        render();
        textarea.focus();
      } catch (e2) {
        show(e2 instanceof LamunError && e2.status === 400 ? t.preRequired : t.error);
      } finally {
        btn.disabled = false;
      }
    };
  }

  function renderThread() {
    const gate = prechatNeeded();
    const want = gate ? [log, pre] : [log, composer];
    if (body.childNodes.length !== want.length || want.some((el, i) => body.childNodes[i] !== el)) body.replaceChildren(...want);
    if (gate) renderPre();
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    const items: [string, () => HTMLElement, (el: HTMLElement) => void][] = [];
    const name = team();
    items.push(['greet', () => messageEl('greet', false, name, txt(settings().greeting, t.greeting)), () => {}]);
    for (const m of (cur && msgs.get(cur)) || []) {
      const mine = m.author_type === 'contact';
      items.push([
        'm:' + m.id,
        () => messageEl('m:' + m.id, mine, m.author_name || name, m.body),
        (el) => {
          syncAtts(el, m.attachments || []);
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
          syncAtts(el, pendingAtts(p));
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
    // Quick replies under the newest message when it is a bot menu and nothing is being sent.
    const list = (cur && msgs.get(cur)) || [];
    const last = list[list.length - 1];
    if (last && last.author_type === 'bot' && last.options && last.options.length && !pend.some((p) => p.conv === cur)) {
      const opts = last.options.slice(0, 12);
      items.push([
        'qr:' + last.id,
        () =>
          h(
            'div',
            { class: 'qr', role: 'group', 'aria-label': t.choices },
            ...opts.map((o) =>
              h(
                'button',
                { type: 'button', 'aria-label': o.value + '. ' + o.label, onclick: () => choose(o.value) },
                /^\d+$/.test(o.value) ? h('b', null, o.value + '.') : null,
                o.label,
              ),
            ),
          ),
        () => {},
      ]);
    }
    // Contact card after the visitor's first message, below the bot's reply and its quick replies.
    const card = cardFields();
    if (card) {
      const sig = 'card:' + JSON.stringify([info && info.contact.id, card]);
      items.push([sig, () => cardEl(card), () => {}]);
    }
    if (cardNote) {
      const n = cardNote;
      items.push(['card-note', () => h('div', { class: 'msg sys', role: 'status' }, h('div', { class: 'bubble' }, n)), (el) => ((el.firstChild as HTMLElement).textContent = n)]);
    }
    if (!online()) {
      const a = away();
      items.push(['away', () => h('div', { class: 'msg sys' }, h('div', { class: 'bubble' }, a)), (el) => ((el.firstChild as HTMLElement).textContent = a)]);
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
    if (atBottom || pend.some((p) => p.conv === cur)) log.scrollTop = log.scrollHeight;
  }

  interface CardFields {
    name: boolean;
    email: boolean;
    copy: boolean;
  }

  /**
   * What the contact card asks, or null when it is not shown: anonymous visitors of apps with
   * `ask_email`, once (answered = `details_prompt`), after their first message in this thread has
   * been stored and the replies to it (the bot's menu) are loaded.
   */
  function cardFields(): CardFields | null {
    const s = settings();
    const c = info && info.contact;
    if (!s.ask_email || !c || !c.id || c.verified || c.details_prompt || cardHidden.has(c.id) || !cur) return null;
    const list = msgs.get(cur) || [];
    if (!list.some((m) => m.author_type === 'contact') || pend.some((p) => p.conv === cur) || loading.has(cur)) return null;
    // Fields the pre-chat form already offered are not asked again.
    const offered = new Set(prechatFields(s).map(([k]) => k));
    const name = !val(c, 'name') && !offered.has('name');
    const email = !val(c, 'email') && !offered.has('email');
    const f = { name, email, copy: !!s.transcript_email && !c.transcript_opt_in && (email || !!val(c, 'email')) };
    return f.name || f.email || f.copy ? f : null;
  }

  function cardEl(f: CardFields): HTMLElement {
    const cs = cardStrings(typeof client.visitorLocale === 'function' ? client.visitorLocale() : undefined, opts.locale);
    const c = (info as SessionInfo).contact;
    const form = h('form', { class: 'card', novalidate: true, 'aria-label': cs.intro }) as HTMLFormElement;
    const name = h('input', { type: 'text', name: 'name', autocomplete: 'name', maxlength: '120', id: 'lc-card-name' }) as HTMLInputElement;
    const email = h('input', { type: 'email', name: 'email', autocomplete: 'email', maxlength: '254', inputmode: 'email', id: 'lc-card-email' }) as HTMLInputElement;
    const copy = h('input', { type: 'checkbox', name: 'transcript' }) as HTMLInputElement;
    copy.checked = true; // only shown when the app emails transcripts
    const err = h('p', { class: 'err', role: 'alert', hidden: true });
    const send = h('button', { type: 'submit' }, cs.send) as HTMLButtonElement;
    const skip = h('button', { class: 'skip', type: 'button' }, cs.skip) as HTMLButtonElement;
    append(form, [
      h('p', null, cs.intro),
      f.name && h('label', { for: 'lc-card-name' }, cs.name),
      f.name && name,
      f.email && h('label', { for: 'lc-card-email' }, cs.email),
      f.email && email,
      f.copy && h('label', { class: 'check' }, copy, h('span', null, cs.copy)),
      err,
      h('div', { class: 'row' }, send, skip),
    ]);
    const show = (msg: string, bad?: HTMLInputElement) => {
      err.hidden = false;
      err.textContent = msg;
      email.removeAttribute('aria-invalid');
      if (bad) (bad.setAttribute('aria-invalid', 'true'), bad.focus());
    };
    const busy = (b: boolean) => ((send.disabled = b), (skip.disabled = b));
    skip.onclick = () => {
      // One tap: the card goes away at once; the server remembers it for next time.
      cardHidden.add(c.id);
      render();
      client.answerContactCard({ action: 'skip' }).then(
        (contact) => {
          if (info && info.contact.id === contact.id) info = { ...info, contact };
        },
        () => {},
      );
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      const n = f.name ? name.value.trim() : '';
      const m = f.email ? email.value.trim() : '';
      if (m && !EMAIL_RE.test(m)) return show(cs.invalid, email);
      const want = f.copy && copy.checked;
      if (want && !m && !val(c, 'email')) return show(cs.needEmail, email);
      busy(true);
      try {
        const contact = await client.answerContactCard({ action: 'submit', ...(n ? { name: n } : null), ...(m ? { email: m } : null), transcript: want });
        if (info) info = { ...info, contact };
        cardNote = contact.transcript_opt_in && contact.email ? cs.thanksCopy.replace('{email}', contact.email) : cs.thanks;
        render();
      } catch (e2) {
        busy(false);
        if (e2 instanceof LamunError && e2.code === 'invalid_email') show(cs.invalid, email);
        else show(cs.error);
      }
    };
    return form;
  }

  // ---- data
  async function refreshApp() {
    appAt = Date.now();
    try {
      const s = await client.session({ refresh: true });
      if (dead) return;
      info = s;
      applySettings();
      render();
    } catch {
      /* keep the last known state */
    }
  }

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
      else if (cur === id && !dead) render(); // the contact card waits for the replies to load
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
    // Files still uploading go with the message (the send waits for them); failed ones stay here.
    const take = ups.filter((u) => !u.err);
    if (!text && !take.some((u) => u.att)) return;
    textarea.value = '';
    grow();
    ups = ups.filter((u) => u.err);
    showAttErr('');
    paintChips();
    const p: Pending = { k: client.newClientId(), body: text, conv: cur, ups: take.length ? take : undefined };
    pend.push(p);
    queueSend(p);
  }

  /** A quick reply sends its value like a typed message. */
  function choose(value: string) {
    const p: Pending = { k: client.newClientId(), body: value, conv: cur };
    pend.push(p);
    queueSend(p);
    if (!quiet) textarea.focus();
  }

  function queueSend(p: Pending) {
    p.failed = false;
    for (const u of p.ups || []) if (u.err) startUpload(u); // retry also retries failed uploads
    render();
    sendChain = sendChain.then(() => sendOne(p));
  }

  async function sendOne(p: Pending) {
    try {
      let ids: string[] | undefined;
      if (p.ups) {
        await Promise.all(p.ups.map((u) => u.p));
        if (p.ups.some((u) => u.err)) throw new Error('upload failed');
        ids = p.ups.map((u) => (u.att as Attachment).id);
      }
      if (p.conv === null) {
        const r = await client.startConversation(p.body, { clientId: p.k, attachmentIds: ids });
        const id = r.conversation.id;
        // The server creates an anonymous visitor's contact with the first message.
        if (info && !info.contact.id && r.conversation.contact_id) info = { ...info, contact: { ...info.contact, id: r.conversation.contact_id } };
        upsertConv(r.conversation);
        for (const q of pend) if (q.conv === null && q !== p) q.conv = id;
        if (cur === null && view === 'thread') cur = id;
        p.conv = id;
        // Joined an open conversation this tab had not loaded: fetch it whole, so the
        // history above the new message is not skipped by the after-seq cursor.
        if (msgs.has(id) || !r.continued) mergeMessages(id, [r.message]);
        // A reply can arrive before the first send returns the conversation ID.
        void loadNew(id);
      } else {
        const m = await client.send(p.conv, p.body, { clientId: p.k, attachmentIds: ids });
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
    if (first && !quiet) first.focus();
  }

  function showThread(id: string | null) {
    view = 'thread';
    cur = id;
    cardNote = '';
    render();
    if (id) {
      void loadNew(id);
      markRead(id);
    }
    if (!quiet) {
      const first = body.contains(pre) ? pre.querySelector('input') : null;
      (first || textarea).focus();
    }
  }

  function open() {
    if (dead || opened) return;
    opened = true;
    panel.hidden = false;
    host.setAttribute('data-open', '');
    launcher.setAttribute('aria-expanded', 'true');
    // re-read the app (online status, settings) on open and every 5 minutes while open
    if (booted && Date.now() - appAt > 10000) void refreshApp();
    clearInterval(appTimer);
    appTimer = setInterval(refreshApp, 300000);
    const openNow = openConv();
    if (view === 'thread') showThread(cur);
    else if (openNow) showThread(openNow.id);
    else if (convs.length === 0) showThread(null);
    else showList();
  }

  function close() {
    closeImage();
    if (page) return void (opts.onClose && opts.onClose());
    if (!opened) return;
    clearInterval(appTimer);
    const hadFocus = root.activeElement != null;
    opened = false;
    panel.hidden = true;
    host.removeAttribute('data-open');
    launcher.setAttribute('aria-expanded', 'false');
    updateBadge();
    fitLabel();
    if (hadFocus) launcher.focus();
  }

  function toggle() {
    if (page) return;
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
      // identity_required: stay hidden until identify(); session_expired (seeded token): until setToken().
      if (!(e instanceof LamunError && /^(identity_required|session_expired)$/.test(e.code)) && typeof console !== 'undefined') console.warn('[Lamun CRM]', e);
      return;
    } finally {
      booting = false;
    }
    if (dead) return;
    booted = true;
    appAt = Date.now();
    host.hidden = false;
    applySettings();
    await refreshList();
    if (dead) return;
    if (!unsub) unsub = client.subscribe(onEvent);
    quiet = page;
    if (opts.open || page) open();
    quiet = false;
    if (opts.onReady) opts.onReady();
  }

  const offSession = client.onSession((s) => {
    if (!s || dead) return;
    if (!booted) return void boot();
    // '' = anonymous visitor without a contact yet: a new session may be someone else.
    const changed = !info || !s.contact.id || info.contact.id !== s.contact.id;
    info = s;
    appAt = Date.now();
    applySettings();
    if (changed) {
      // a different person (identify/logout): drop what the previous one saw
      convs = [];
      msgs.clear();
      els.forEach((el) => el.remove());
      els.clear();
      pend = [];
      for (const u of ups) if (u.ctrl && !u.att) u.ctrl.abort();
      ups = [];
      paintChips();
      showAttErr('');
      cur = null;
      view = 'list';
      cardNote = '';
      cardHidden.clear();
      preSig = '';
      pre.replaceChildren();
      void refreshList().then(() => {
        if (opened) {
          const openNow = openConv();
          if (openNow) showThread(openNow.id);
          else if (convs.length) showList();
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
    async setContact(fields) {
      const contact = await client.updateContact(fields);
      if (info && (!info.contact.id || info.contact.id === contact.id)) info = { ...info, contact };
      if (!dead) render();
      return contact;
    },
    track: (n, p) => client.track(n, p),
    unreadCount: unread,
    shutdown(o = {}) {
      if (dead) return;
      dead = true;
      for (const u of ups) if (u.ctrl && !u.att) u.ctrl.abort();
      clearTimeout(listTimer);
      clearInterval(appTimer);
      window.removeEventListener('resize', fitLabel);
      if (unsub) unsub();
      offSession();
      document.removeEventListener('visibilitychange', onVisible);
      host.remove();
      if (o.logout) client.logout();
    },
  };
}
