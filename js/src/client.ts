import { LamunError, errorFromBody, errorFromResponse } from './errors';
import { createSSEParser, type SSEParser } from './sse';
import { defaultStorage, memoryStorage, randomId, safe, type StorageLike } from './storage';
import type { Attachment, ContactCardAnswer, Conversation, Message, SessionInfo, StreamEvent, WidgetContact } from './types';

export const DEFAULT_BASE_URL = 'https://crm.lamun.id';

const LOCALE_RE = /^[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})*$/;

/**
 * Native / desktop app identity, sent as `X-Lamun-*` headers on every `/v1/widget/*` request.
 * Only for apps whose CRM integration is `mobile` or `desktop`; never set it on a website.
 */
export type PlatformOptions =
  | { os: 'windows' | 'macos' | 'linux'; appId: string }
  | { os: 'android'; appId: string; /** Signing-certificate SHA-256 or SHA-1 (hex, colons optional). */ cert: string }
  | { os: 'ios'; appId: string; /** Apple Team ID, when known. */ teamId?: string };

export interface ClientOptions {
  /** Publishable key, `pk_live_…`. */
  appKey: string;
  /** API origin. Default `https://crm.lamun.id`. */
  baseUrl?: string;
  /** Where anon_id and the visitor token live. Default: localStorage (memory fallback). */
  storage?: StorageLike;
  /** Custom fetch (tests, React Native polyfills). Default: global fetch. */
  fetch?: typeof fetch;
  /** Mobile / desktop app identity (adds `X-Lamun-Platform`, `X-Lamun-App-Id`, …). */
  platform?: PlatformOptions;
  /**
   * Use this visitor token (`vt_…`) created elsewhere, e.g. by the host app of a web view.
   * The client then never creates sessions itself: when the token is rejected (`401
   * session_expired`) it calls `onSessionExpired` and waits for `setToken()`. Without an explicit
   * `storage`, nothing is persisted.
   */
  token?: string;
  /** Called when a seeded `token` is rejected. Provide a fresh one with `client.setToken()`. */
  onSessionExpired?: () => void;
  /**
   * Visitor language for the CRM's auto-respond bot, sent as `X-Lamun-Locale` with messages
   * (BCP 47, e.g. `pt-BR`). A function is read at send time. Default: the page's `<html lang>`,
   * else `navigator.language`.
   */
  locale?: string | (() => string | undefined);
}

export interface IdentifyInput {
  /** Your user id (`external_id` in the CRM). */
  id: string;
  /** hex(HMAC-SHA256(secret key, id)), computed on YOUR server. */
  userHash: string;
  name?: string;
  email?: string;
  phone?: string;
  attributes?: Record<string, unknown>;
}

export interface SendOptions {
  /** Idempotency key; reuse it when retrying the same message. Auto-generated when omitted. */
  clientId?: string;
  /** Automatic retries on network errors, 5xx and 429 (same client_id). Default 2. */
  retries?: number;
  /**
   * Ids of attachments uploaded with `uploadAttachment()` (at most 5). With at least one, `body`
   * may be `''`.
   */
  attachmentIds?: string[];
}

export interface UploadOptions {
  /** Upload progress in bytes (browsers with XMLHttpRequest; otherwise only at the end). */
  onProgress?: (loaded: number, total: number) => void;
  /** Aborts the upload (rejects with code `aborted`). */
  signal?: AbortSignal;
}

export interface MessagesQuery {
  after?: number;
  before?: number;
  limit?: number;
}

export interface SubscribeOptions {
  /** Connection errors (the loop keeps reconnecting unless the error is permanent). */
  onError?: (err: unknown) => void;
  /** Reconnect backoff bounds in ms. Defaults 1000 / 30000. */
  minDelayMs?: number;
  maxDelayMs?: number;
}

export interface LamunClient {
  readonly appKey: string;
  readonly baseUrl: string;
  identify(user: IdentifyInput): Promise<SessionInfo>;
  logout(): void;
  session(opts?: { refresh?: boolean }): Promise<SessionInfo>;
  conversations(): Promise<Conversation[]>;
  /**
   * Sends a visitor message without a conversation ID. While the visitor still has an
   * open conversation the server adds it there (`continued: true`); otherwise a new
   * conversation starts (servers since 2026-12-27; older ones always start one).
   */
  startConversation(body: string, opts?: SendOptions): Promise<{ conversation: Conversation; message: Message; continued?: boolean }>;
  messages(conversationId: string, query?: MessagesQuery): Promise<Message[]>;
  send(conversationId: string, body: string, opts?: SendOptions): Promise<Message>;
  /**
   * Uploads one file for the next message and returns it; send its `id` in
   * `SendOptions.attachmentIds`. The server checks the real type and size (see
   * `session().app.attachments`). Errors: `too_large` (`details.kind`, `details.limit`),
   * `unsupported_type`, `rate_limited`, `quota_exceeded`, `attachments_unavailable`, `aborted`.
   */
  uploadAttachment(file: Blob, name?: string, opts?: UploadOptions): Promise<Attachment>;
  markRead(conversationId: string): Promise<void>;
  updateContact(fields: { name?: string; email?: string; phone?: string }): Promise<WidgetContact>;
  /** Answers the contact card (anonymous visitors only; `409` for verified users). Once per visitor. */
  answerContactCard(answer: ContactCardAnswer): Promise<WidgetContact>;
  /** The visitor language sent as `X-Lamun-Locale` (option `locale`, else `<html lang>`, else the browser's). */
  visitorLocale(): string | undefined;
  track(name: string, properties?: Record<string, unknown>): Promise<void>;
  subscribe(handler: (ev: StreamEvent) => void, opts?: SubscribeOptions): () => void;
  /** Called whenever the session changes (new token, identify, logout). Returns an unsubscribe fn. */
  onSession(listener: (info: SessionInfo | null) => void): () => void;
  /** A fresh client_id for idempotent sends. */
  newClientId(): string;
  /** Switches to a visitor token created elsewhere (resume after `onSessionExpired`). */
  setToken(token: string): Promise<SessionInfo>;
}

const SESSION_CODES = ['session_expired', 'session_required'];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Small non-cryptographic fingerprint (FNV-1a) so a raw user_hash is never stored. */
function fingerprint(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

function clean<T extends object>(o: T): Partial<T> {
  const out: Partial<T> = {};
  for (const k in o) if (o[k] !== undefined) out[k] = o[k];
  return out;
}

const OS = ['windows', 'macos', 'linux', 'android', 'ios'];

function platformHeaders(p?: PlatformOptions): Record<string, string> {
  const hd: Record<string, string> = {};
  if (!p) return hd;
  if (OS.indexOf(p.os) < 0 || !p.appId) throw new LamunError(0, 'invalid', 'platform needs a valid os and appId');
  hd['X-Lamun-Platform'] = p.os;
  hd['X-Lamun-App-Id'] = p.appId;
  if (p.os === 'android') {
    if (!p.cert) throw new LamunError(0, 'invalid', 'android platform needs cert');
    hd['X-Lamun-App-Cert'] = p.cert;
  }
  if (p.os === 'ios' && p.teamId) hd['X-Lamun-Team-Id'] = p.teamId;
  return hd;
}

/** Creates a headless Lamun CRM client for browsers and mobile web views. */
export function createClient(o: ClientOptions): LamunClient {
  if (!o || !o.appKey) throw new LamunError(0, 'invalid', 'appKey is required');
  // Closure state (not class fields) keeps the widget.js bundle small after minification.
  const appKey = o.appKey;
  const baseUrl = (o.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const fetchImpl = o.fetch || globalThis.fetch;
  const f: typeof fetch = (input, init) => fetchImpl(input, init);
  const external = typeof o.token === 'string';
  const ph = platformHeaders(o.platform);
  const store = safe(o.storage || (external ? memoryStorage() : defaultStorage()));
  const key = (n: string) => 'lamun_crm:' + appKey + ':' + n;

  let anonId = '';
  let token = external ? o.token || null : store.getItem(key('token'));
  let uid = store.getItem(key('uid')) || ''; // external id the stored token belongs to ('' = anonymous)
  let identity: IdentifyInput | null = null;
  let dirty = false;
  let info: SessionInfo | null = null;
  let inflight: Promise<string> | null = null;
  const listeners = new Set<(info: SessionInfo | null) => void>();

  const rotateAnon = () => {
    anonId = randomId(32);
    store.setItem(key('anon_id'), anonId);
  };
  anonId = store.getItem(key('anon_id')) || '';
  if (!anonId) rotateAnon();

  const saveToken = (t: string | null, u = '', fp = '') => {
    token = t;
    uid = t ? u : '';
    for (const [n, v] of [['token', t], ['uid', u], ['fp', fp]] as const) {
      if (t) store.setItem(key(n), v as string);
      else store.removeItem(key(n));
    }
  };

  const emit = () => {
    for (const l of Array.from(listeners)) {
      try {
        l(info);
      } catch (e) {
        setTimeout(() => {
          throw e;
        });
      }
    }
  };

  const onSession = (l: (info: SessionInfo | null) => void) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  };

  const newClientId = () => 'c_' + randomId(22);

  const call = async (url: string, init: RequestInit): Promise<Response> => {
    try {
      return await f(url, init);
    } catch (e) {
      throw new LamunError(0, 'network_error', (e as Error)?.message);
    }
  };

  /** Returns a valid token, creating a session when there is none or identity changed. */
  const ensureSession = async (): Promise<string> => {
    for (;;) {
      if (inflight) {
        const t = await inflight;
        if (!dirty && token === t) return t;
        continue;
      }
      if (token && (!dirty || external)) return token;
      if (external) throw new LamunError(401, 'session_expired', 'no visitor token');
      const p: Promise<string> = createSession().finally(() => {
        if (inflight === p) inflight = null;
      });
      inflight = p;
      return p;
    }
  };

  const createSession = async (): Promise<string> => {
    const user = identity;
    dirty = false;
    // A dead token of a verified user without identify() in this page: start over
    // anonymously with a fresh anon_id (the old one was merged into that user).
    if (!user && uid) {
      saveToken(null);
      rotateAnon();
    }
    const body: Record<string, unknown> = { app_key: appKey, anon_id: anonId };
    if (user) {
      body.user = clean({
        id: user.id,
        user_hash: user.userHash,
        name: user.name,
        email: user.email,
        phone: user.phone,
        attributes: user.attributes,
      });
    }
    let res: Response;
    try {
      res = await call(baseUrl + '/v1/widget/session', {
        method: 'POST',
        headers: { ...ph, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw await errorFromResponse(res);
    } catch (e) {
      if (user && (e as LamunError).retryable) dirty = true;
      throw e;
    }
    const j = await res.json();
    if (!user && typeof j.anon_id === 'string' && j.anon_id !== anonId) {
      anonId = j.anon_id;
      store.setItem(key('anon_id'), anonId);
    }
    saveToken(j.token, user ? user.id : '', user ? fingerprint(JSON.stringify(user)) : '');
    info = { contact: j.contact, app: j.app };
    emit();
    return j.token;
  };

  const dropToken = (used: string) => {
    if (token !== used) return;
    saveToken(null);
    if (external && o.onSessionExpired) {
      try {
        o.onSessionExpired();
      } catch (e) {
        setTimeout(() => {
          throw e;
        });
      }
    }
  };

  const req = async <T>(method: string, path: string, body?: unknown, retried = false, extra?: Record<string, string>): Promise<T> => {
    const t = await ensureSession();
    const headers: Record<string, string> = { ...ph, ...extra, Authorization: 'Bearer ' + t };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await call(baseUrl + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!res.ok) {
      const err = await errorFromResponse(res);
      if (res.status === 401 && !retried && SESSION_CODES.indexOf(err.code) >= 0) {
        dropToken(t);
        if (!external) return req<T>(method, path, body, true, extra);
      }
      throw err;
    }
    if (res.status === 202 || res.status === 204) return undefined as T;
    return (await res.json()) as T;
  };

  const retrying = async <T>(fn: () => Promise<T>, retries = 2): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        if (!(e instanceof LamunError) || !e.retryable || attempt >= retries) throw e;
        await sleep(400 * 2 ** attempt);
      }
    }
  };

  const conv = (id: string) => '/v1/widget/conversations/' + encodeURIComponent(id);

  /** POST raw bytes with progress: XMLHttpRequest in browsers, fetch elsewhere (or with a custom fetch). */
  const post = (url: string, headers: Record<string, string>, file: Blob, uo: UploadOptions): Promise<[number, string]> => {
    const aborted = () => new LamunError(0, 'aborted', 'upload aborted');
    if (uo.signal && uo.signal.aborted) return Promise.reject(aborted());
    if (o.fetch || typeof XMLHttpRequest === 'undefined') {
      return call(url, { method: 'POST', headers, body: file, signal: uo.signal }).then(
        async (res) => {
          if (uo.onProgress && res.ok) uo.onProgress(file.size, file.size);
          return [res.status, await res.text()] as [number, string];
        },
        (e) => {
          throw uo.signal && uo.signal.aborted ? aborted() : e;
        },
      );
    }
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('POST', url);
      for (const k in headers) x.setRequestHeader(k, headers[k]);
      if (uo.onProgress) {
        const cb = uo.onProgress;
        x.upload.onprogress = (e) => cb(e.loaded, e.lengthComputable ? e.total : file.size);
      }
      x.onload = () => resolve([x.status, x.responseText]);
      x.onerror = () => reject(new LamunError(0, 'network_error', 'upload failed'));
      x.onabort = () => reject(aborted());
      if (uo.signal) uo.signal.addEventListener('abort', () => x.abort());
      x.send(file);
    });
  };

  const upload = async (file: Blob, name: string, uo: UploadOptions, retried = false): Promise<Attachment> => {
    const t = await ensureSession();
    const url = baseUrl + '/v1/widget/attachments?name=' + encodeURIComponent(name);
    const [status, text] = await post(url, { ...ph, Authorization: 'Bearer ' + t, 'Content-Type': 'application/octet-stream' }, file, uo);
    if (status < 200 || status > 299) {
      const err = errorFromBody(status, text);
      if (status === 401 && !retried && SESSION_CODES.indexOf(err.code) >= 0) {
        dropToken(t);
        if (!external) return upload(file, name, uo, true);
      }
      throw err;
    }
    return JSON.parse(text).attachment as Attachment;
  };

  /** Message body with optional attachment ids. */
  const msgBody = (body: string, client_id: string, ids?: string[]) => (ids && ids.length ? { body, client_id, attachment_ids: ids } : { body, client_id });

  /** X-Lamun-Locale for message requests (the bot answers in this language when it has it). */
  const localeHeader = (): Record<string, string> | undefined => {
    let v: string | undefined;
    try {
      v = typeof o.locale === 'function' ? o.locale() : o.locale;
      if (!v && typeof document !== 'undefined' && document.documentElement) v = document.documentElement.lang;
      if (!v && typeof navigator !== 'undefined') v = navigator.language;
    } catch {
      v = undefined;
    }
    return v && LOCALE_RE.test(v) ? { 'X-Lamun-Locale': v } : undefined;
  };

  const session = async (opts: { refresh?: boolean } = {}): Promise<SessionInfo> => {
    await ensureSession();
    if (!info || opts.refresh) info = await req<SessionInfo>('GET', '/v1/widget/session');
    return info;
  };

  const subscribe = (handler: (ev: StreamEvent) => void, opts: SubscribeOptions = {}): (() => void) => {
    const min = opts.minDelayMs ?? 1000;
    const max = opts.maxDelayMs ?? 30000;
    let stopped = false;
    let ctrl: AbortController | null = null;
    let attempt = 0;
    let connected = false;
    let restart = false;
    let wake: (() => void) | null = null;
    let hint: number | undefined;

    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(() => ((wake = null), resolve()), ms);
        wake = () => (clearTimeout(t), (wake = null), resolve());
      });
    const deliver = (ev: StreamEvent) => {
      try {
        handler(ev);
      } catch (e) {
        setTimeout(() => {
          throw e;
        });
      }
    };
    const backoff = () => {
      const base = Math.max(min, hint ?? min);
      const d = Math.min(max, base * 2 ** attempt++);
      return Math.round(d * (0.75 + Math.random() * 0.5));
    };
    // A new token (identify, logout, re-created session) restarts the stream at once.
    const off = onSession(() => {
      restart = true;
      if (ctrl) ctrl.abort();
      if (wake) wake();
    });

    const run = async () => {
      while (!stopped) {
        let reconnect = false;
        let parser: SSEParser | null = null;
        try {
          const t = await ensureSession();
          restart = false;
          if (stopped) return;
          const c = (ctrl = new AbortController());
          const res = await f(baseUrl + '/v1/widget/stream', {
            headers: { ...ph, Authorization: 'Bearer ' + t, Accept: 'text/event-stream' },
            cache: 'no-store',
            signal: c.signal,
          });
          if (!res.ok) {
            const err = await errorFromResponse(res);
            if (res.status === 401 && SESSION_CODES.indexOf(err.code) >= 0) dropToken(t);
            else if (!err.retryable) stopped = true; // permanent: origin_not_allowed, identity_required, unknown_app …
            throw err;
          }
          if (!res.body) throw new LamunError(0, 'stream_unsupported', 'streaming responses are not supported here');
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          parser = createSSEParser((m) => {
            if (m.event === 'reconnect') {
              reconnect = true;
              c.abort();
              return;
            }
            let data = {};
            try {
              data = m.data ? JSON.parse(m.data) : {};
            } catch {
              /* ids-only payloads; ignore garbage */
            }
            if (m.event === 'ready') {
              attempt = 0;
              deliver({ type: 'ready', data, reconnected: connected });
              connected = true;
            } else deliver({ type: m.event, data });
          });
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            parser.push(dec.decode(value, { stream: true }));
          }
        } catch (e) {
          if (stopped && !(e instanceof LamunError)) return; // unsubscribed
          if (!reconnect && !restart && opts.onError) opts.onError(e);
        }
        if (parser) hint = parser.retry() ?? hint;
        if (stopped) break;
        // Server asked to reconnect, or the session changed: go now. Otherwise back off.
        if (!reconnect && !restart) await wait(backoff());
      }
      off();
    };

    void run();
    return () => {
      stopped = true;
      off();
      if (ctrl) ctrl.abort();
      if (wake) wake();
    };
  };

  return {
    appKey,
    baseUrl,
    onSession,
    newClientId,
    session,
    subscribe,

    async setToken(t) {
      if (!t) throw new LamunError(0, 'invalid', 'setToken() needs a token');
      identity = null;
      dirty = false;
      saveToken(t);
      info = null;
      info = await req<SessionInfo>('GET', '/v1/widget/session');
      emit();
      return info;
    },

    identify(user) {
      if (external) return Promise.reject(new LamunError(0, 'invalid', 'identify() is not available with a seeded token'));
      if (!user || !user.id || !user.userHash) {
        return Promise.reject(new LamunError(0, 'invalid', 'identify() needs id and userHash'));
      }
      if (uid && uid !== user.id) {
        // Another user signed in on this device: never reuse their session or anon history.
        saveToken(null);
        rotateAnon();
        info = null;
      }
      identity = user;
      if (!(token && uid === user.id && store.getItem(key('fp')) === fingerprint(JSON.stringify(user)))) dirty = true;
      return session().catch((e) => {
        if (identity === user && e instanceof LamunError && !e.retryable) {
          identity = null;
          dirty = false;
        }
        throw e;
      });
    },

    logout() {
      identity = null;
      dirty = false;
      info = null;
      saveToken(null);
      rotateAnon();
      emit();
    },

    async conversations() {
      return (await req<{ conversations: Conversation[] }>('GET', '/v1/widget/conversations')).conversations || [];
    },

    async startConversation(body, opts = {}) {
      const client_id = opts.clientId || newClientId();
      const r = await retrying(() => req<{ conversation: Conversation; message: Message; continued?: boolean }>('POST', '/v1/widget/conversations', msgBody(body, client_id, opts.attachmentIds), false, localeHeader()), opts.retries);
      // Anonymous visitors get their contact with the first message.
      if (info && !info.contact.id && r.conversation.contact_id) info = { ...info, contact: { ...info.contact, id: r.conversation.contact_id } };
      return r;
    },

    async messages(conversationId, q = {}) {
      const p: string[] = [];
      for (const k of ['after', 'before', 'limit'] as const) if (q[k] != null) p.push(k + '=' + encodeURIComponent(String(q[k])));
      return (await req<{ messages: Message[] }>('GET', conv(conversationId) + '/messages' + (p.length ? '?' + p.join('&') : ''))).messages || [];
    },

    async send(conversationId, body, opts = {}) {
      const client_id = opts.clientId || newClientId();
      return (await retrying(() => req<{ message: Message }>('POST', conv(conversationId) + '/messages', msgBody(body, client_id, opts.attachmentIds), false, localeHeader()), opts.retries)).message;
    },

    uploadAttachment(file, name, uo = {}) {
      const n = name || (file as File).name || 'file';
      return upload(file, n, uo);
    },

    markRead(conversationId) {
      return req<void>('POST', conv(conversationId) + '/read');
    },

    async updateContact(fields) {
      const { contact } = await req<{ contact: WidgetContact }>('PATCH', '/v1/widget/contact', clean({ name: fields.name, email: fields.email, phone: fields.phone }));
      if (info) info = { ...info, contact };
      return contact;
    },

    async answerContactCard(answer) {
      const body = clean({ action: answer.action, name: answer.name, email: answer.email, transcript: answer.transcript });
      const { contact } = await req<{ contact: WidgetContact }>('POST', '/v1/widget/contact/card', body, false, localeHeader());
      if (info) info = { ...info, contact };
      return contact;
    },

    visitorLocale() {
      const h = localeHeader();
      return h ? h['X-Lamun-Locale'] : undefined;
    },

    track(name, properties) {
      return req<void>('POST', '/v1/widget/events', properties ? { name, properties } : { name });
    },
  };
}
