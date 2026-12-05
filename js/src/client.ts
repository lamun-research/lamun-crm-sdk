import { LamunError, errorFromResponse } from './errors';
import { createSSEParser, type SSEParser } from './sse';
import { defaultStorage, randomId, safe, type StorageLike } from './storage';
import type { Conversation, Message, SessionInfo, StreamEvent, WidgetContact } from './types';

export const DEFAULT_BASE_URL = 'https://crm.lamun.id';

export interface ClientOptions {
  /** Publishable key, `pk_live_…`. */
  appKey: string;
  /** API origin. Default `https://crm.lamun.id`. */
  baseUrl?: string;
  /** Where anon_id and the visitor token live. Default: localStorage (memory fallback). */
  storage?: StorageLike;
  /** Custom fetch (tests, React Native polyfills). Default: global fetch. */
  fetch?: typeof fetch;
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
  startConversation(body: string, opts?: SendOptions): Promise<{ conversation: Conversation; message: Message }>;
  messages(conversationId: string, query?: MessagesQuery): Promise<Message[]>;
  send(conversationId: string, body: string, opts?: SendOptions): Promise<Message>;
  markRead(conversationId: string): Promise<void>;
  updateContact(fields: { name?: string; email?: string; phone?: string }): Promise<WidgetContact>;
  track(name: string, properties?: Record<string, unknown>): Promise<void>;
  subscribe(handler: (ev: StreamEvent) => void, opts?: SubscribeOptions): () => void;
  /** Called whenever the session changes (new token, identify, logout). Returns an unsubscribe fn. */
  onSession(listener: (info: SessionInfo | null) => void): () => void;
  /** A fresh client_id for idempotent sends. */
  newClientId(): string;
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

class Client implements LamunClient {
  readonly appKey: string;
  readonly baseUrl: string;
  private f: typeof fetch;
  private s: StorageLike;
  private k: (name: string) => string;
  private anonId: string;
  private token: string | null;
  private uid: string; // external id the stored token belongs to ('' = anonymous)
  private identity: IdentifyInput | null = null;
  private dirty = false;
  private info: SessionInfo | null = null;
  private inflight: Promise<string> | null = null;
  private listeners = new Set<(info: SessionInfo | null) => void>();

  constructor(o: ClientOptions) {
    if (!o || !o.appKey) throw new LamunError(0, 'invalid', 'appKey is required');
    this.appKey = o.appKey;
    this.baseUrl = (o.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
    const f = o.fetch || globalThis.fetch;
    this.f = (input, init) => f(input, init);
    this.s = safe(o.storage || defaultStorage());
    const prefix = 'lamun_crm:' + o.appKey + ':';
    this.k = (n) => prefix + n;
    this.anonId = this.s.getItem(this.k('anon_id')) || this.rotateAnon();
    this.token = this.s.getItem(this.k('token'));
    this.uid = this.s.getItem(this.k('uid')) || '';
  }

  private rotateAnon(): string {
    this.anonId = randomId(32);
    this.s.setItem(this.k('anon_id'), this.anonId);
    return this.anonId;
  }

  private setToken(token: string | null, uid = '', fp = '') {
    this.token = token;
    this.uid = token ? uid : '';
    if (token) {
      this.s.setItem(this.k('token'), token);
      this.s.setItem(this.k('uid'), uid);
      this.s.setItem(this.k('fp'), fp);
    } else {
      this.s.removeItem(this.k('token'));
      this.s.removeItem(this.k('uid'));
      this.s.removeItem(this.k('fp'));
    }
  }

  private emit() {
    for (const l of Array.from(this.listeners)) {
      try {
        l(this.info);
      } catch (e) {
        setTimeout(() => {
          throw e;
        });
      }
    }
  }

  onSession(listener: (info: SessionInfo | null) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  newClientId() {
    return 'c_' + randomId(22);
  }

  /** Returns a valid token, creating a session when there is none or identity changed. */
  private async ensureSession(): Promise<string> {
    for (;;) {
      if (this.inflight) {
        const t = await this.inflight;
        if (!this.dirty && this.token === t) return t;
        continue;
      }
      if (this.token && !this.dirty) return this.token;
      const p: Promise<string> = this.createSession().finally(() => {
        if (this.inflight === p) this.inflight = null;
      });
      this.inflight = p;
      return p;
    }
  }

  private async createSession(): Promise<string> {
    const user = this.identity;
    this.dirty = false;
    // A dead token of a verified user without identify() in this page: start over
    // anonymously with a fresh anon_id (the old one was merged into that user).
    if (!user && this.uid) {
      this.setToken(null);
      this.rotateAnon();
    }
    const body: Record<string, unknown> = { app_key: this.appKey, anon_id: this.anonId };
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
      res = await this.f(this.baseUrl + '/v1/widget/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (e) {
      if (user) this.dirty = true;
      throw new LamunError(0, 'network_error', (e as Error)?.message);
    }
    if (!res.ok) {
      const err = await errorFromResponse(res);
      if (user && err.retryable) this.dirty = true;
      throw err;
    }
    const j = await res.json();
    if (!user && typeof j.anon_id === 'string' && j.anon_id !== this.anonId) {
      this.anonId = j.anon_id;
      this.s.setItem(this.k('anon_id'), j.anon_id);
    }
    this.setToken(j.token, user ? user.id : '', user ? fingerprint(JSON.stringify(user)) : '');
    this.info = { contact: j.contact, app: j.app };
    this.emit();
    return j.token;
  }

  private dropToken(used: string) {
    if (this.token === used) this.setToken(null, '');
  }

  private async req<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
    const token = await this.ensureSession();
    const headers: Record<string, string> = { Authorization: 'Bearer ' + token };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await this.f(this.baseUrl + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw new LamunError(0, 'network_error', (e as Error)?.message);
    }
    if (!res.ok) {
      const err = await errorFromResponse(res);
      if (res.status === 401 && !retried && SESSION_CODES.indexOf(err.code) >= 0) {
        this.dropToken(token);
        return this.req<T>(method, path, body, true);
      }
      throw err;
    }
    if (res.status === 202 || res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  private async retrying<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        if (!(e instanceof LamunError) || !e.retryable || attempt >= retries) throw e;
        await sleep(400 * 2 ** attempt);
      }
    }
  }

  identify(user: IdentifyInput): Promise<SessionInfo> {
    if (!user || !user.id || !user.userHash) {
      return Promise.reject(new LamunError(0, 'invalid', 'identify() needs id and userHash'));
    }
    if (this.uid && this.uid !== user.id) {
      // Another user signed in on this device: never reuse their session or anon history.
      this.setToken(null);
      this.rotateAnon();
      this.info = null;
    }
    this.identity = user;
    const same = this.token && this.uid === user.id && this.s.getItem(this.k('fp')) === fingerprint(JSON.stringify(user));
    if (!same) this.dirty = true;
    return this.session().catch((e) => {
      if (this.identity === user && e instanceof LamunError && !e.retryable) {
        this.identity = null;
        this.dirty = false;
      }
      throw e;
    });
  }

  logout() {
    this.identity = null;
    this.dirty = false;
    this.info = null;
    this.setToken(null);
    this.rotateAnon();
    this.emit();
  }

  async session(opts: { refresh?: boolean } = {}): Promise<SessionInfo> {
    await this.ensureSession();
    if (!this.info || opts.refresh) {
      this.info = await this.req<SessionInfo>('GET', '/v1/widget/session');
    }
    return this.info;
  }

  async conversations() {
    return (await this.req<{ conversations: Conversation[] }>('GET', '/v1/widget/conversations')).conversations || [];
  }

  startConversation(body: string, opts: SendOptions = {}) {
    const client_id = opts.clientId || this.newClientId();
    return this.retrying(
      () => this.req<{ conversation: Conversation; message: Message }>('POST', '/v1/widget/conversations', { body, client_id }),
      opts.retries,
    );
  }

  async messages(conversationId: string, q: MessagesQuery = {}) {
    const p: string[] = [];
    for (const k of ['after', 'before', 'limit'] as const) if (q[k] != null) p.push(k + '=' + encodeURIComponent(String(q[k])));
    const path = '/v1/widget/conversations/' + encodeURIComponent(conversationId) + '/messages' + (p.length ? '?' + p.join('&') : '');
    return (await this.req<{ messages: Message[] }>('GET', path)).messages || [];
  }

  async send(conversationId: string, body: string, opts: SendOptions = {}) {
    const client_id = opts.clientId || this.newClientId();
    const path = '/v1/widget/conversations/' + encodeURIComponent(conversationId) + '/messages';
    return (await this.retrying(() => this.req<{ message: Message }>('POST', path, { body, client_id }), opts.retries)).message;
  }

  markRead(conversationId: string) {
    return this.req<void>('POST', '/v1/widget/conversations/' + encodeURIComponent(conversationId) + '/read');
  }

  async updateContact(fields: { name?: string; email?: string; phone?: string }) {
    const { contact } = await this.req<{ contact: WidgetContact }>('PATCH', '/v1/widget/contact', clean({ name: fields.name, email: fields.email, phone: fields.phone }));
    if (this.info) this.info = { ...this.info, contact };
    return contact;
  }

  track(name: string, properties?: Record<string, unknown>) {
    return this.req<void>('POST', '/v1/widget/events', properties ? { name, properties } : { name });
  }

  subscribe(handler: (ev: StreamEvent) => void, opts: SubscribeOptions = {}): () => void {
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
    // A new token (identify, logout, re-created session) restarts the stream at once.
    const off = this.onSession(() => {
      restart = true;
      if (ctrl) ctrl.abort();
      if (wake) wake();
    });

    const run = async () => {
      while (!stopped) {
        let reconnect = false;
        let parser: SSEParser | null = null;
        try {
          const token = await this.ensureSession();
          restart = false;
          if (stopped) return;
          const c = (ctrl = new AbortController());
          const res = await this.f(this.baseUrl + '/v1/widget/stream', {
            headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' },
            cache: 'no-store',
            signal: c.signal,
          });
          if (!res.ok) {
            const err = await errorFromResponse(res);
            if (res.status === 401 && SESSION_CODES.indexOf(err.code) >= 0) {
              this.dropToken(token);
            } else if (!err.retryable) {
              stopped = true; // permanent: origin_not_allowed, identity_required, unknown_app …
            }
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
          if (!reconnect && !restart) {
            if (opts.onError) opts.onError(e);
          }
        }
        if (parser) hint = parser.retry() ?? hint;
        if (stopped) break;
        // Server asked to reconnect, or the session changed: go now. Otherwise back off.
        if (!reconnect && !restart) await wait(backoff());
      }
      off();
    };

    const backoff = () => {
      const base = Math.max(min, hint ?? min);
      const d = Math.min(max, base * 2 ** attempt++);
      return Math.round(d * (0.75 + Math.random() * 0.5));
    };

    void run();
    return () => {
      stopped = true;
      off();
      if (ctrl) ctrl.abort();
      if (wake) wake();
    };
  }
}

/** Creates a headless Lamun CRM client for browsers and mobile web views. */
export function createClient(options: ClientOptions): LamunClient {
  return new Client(options);
}
