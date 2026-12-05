/**
 * Server-side helpers for Node 18+. Never ship this entry (or your secret key) to browsers.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { LamunError, errorFromResponse } from '../errors';
import type { Contact, Conversation, Message } from '../types';

export { LamunError };

/** user_hash for identity verification: hex(HMAC-SHA256(secretKey, userId)). */
export function userHash(secretKey: string, userId: string): string {
  return createHmac('sha256', secretKey).update(String(userId), 'utf8').digest('hex');
}

export interface VerifyWebhookOptions {
  /** Max age of the `t=` timestamp in seconds. Default 300. 0 disables the check. */
  toleranceSec?: number;
  /** Current unix time in seconds (tests). */
  now?: number;
}

/**
 * Checks a `Lamun-Signature: t=<unix>,v1=<hex>` header against the RAW request
 * body (exact bytes, before JSON parsing). Constant-time; accepts any of several
 * `v1=` entries. Returns false on any mismatch, malformed header or stale timestamp.
 */
export function verifyWebhook(
  rawBody: string | Uint8Array,
  signatureHeader: string | null | undefined,
  whsecSecret: string,
  opts: VerifyWebhookOptions = {},
): boolean {
  if (!signatureHeader || !whsecSecret) return false;
  let t = '';
  const sigs: string[] = [];
  for (const part of String(signatureHeader).split(',')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === 't') t = v;
    else if (k === 'v1') sigs.push(v.toLowerCase());
  }
  if (!/^\d{1,12}$/.test(t) || sigs.length === 0) return false;
  const tolerance = opts.toleranceSec ?? 300;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  if (tolerance > 0 && Math.abs(now - Number(t)) > tolerance) return false;

  const body = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : Buffer.from(rawBody);
  const expected = createHmac('sha256', whsecSecret).update(t + '.').update(body).digest();
  let ok = false;
  for (const s of sigs) {
    if (!/^[0-9a-f]{64}$/.test(s)) continue;
    // No early exit: compare every candidate.
    if (timingSafeEqual(expected, Buffer.from(s, 'hex'))) ok = true;
  }
  return ok;
}

export interface ServerClientOptions {
  /** `sk_live_…` secret key. */
  secretKey: string;
  /** Default `https://crm.lamun.id`. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

export interface ContactInput {
  externalId: string;
  name?: string;
  email?: string;
  phone?: string;
  /** Merged into existing attributes. */
  attributes?: Record<string, unknown>;
}

export interface BotMessageInput {
  body: string;
  /** Shown as the sender; defaults to the app name. */
  authorName?: string;
  /** Idempotency key; auto-generated. Reuse it when retrying yourself. */
  clientId?: string;
}

const enc = encodeURIComponent;

function newClientId() {
  return 's_' + randomBytes(16).toString('hex');
}

/** Wraps the `/v1` server endpoints (secret key auth). */
export class ServerClient {
  private key: string;
  private base: string;
  private f: typeof fetch;

  constructor(opts: ServerClientOptions) {
    if (!opts || !opts.secretKey) throw new LamunError(0, 'invalid', 'secretKey is required');
    this.key = opts.secretKey;
    this.base = (opts.baseUrl || 'https://crm.lamun.id').replace(/\/+$/, '');
    const f = opts.fetch || globalThis.fetch;
    this.f = (i, init) => f(i, init);
  }

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Authorization: 'Bearer ' + this.key, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await this.f(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      throw new LamunError(0, 'network_error', (e as Error)?.message);
    }
    if (!res.ok) throw await errorFromResponse(res);
    if (res.status === 202 || res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  /** POST /v1/contacts (upsert by external id). */
  async upsertContact(c: ContactInput): Promise<Contact> {
    const body: Record<string, unknown> = { external_id: c.externalId };
    for (const k of ['name', 'email', 'phone', 'attributes'] as const) if (c[k] !== undefined) body[k] = c[k];
    return (await this.req<{ contact: Contact }>('POST', '/v1/contacts', body)).contact;
  }

  /** GET /v1/contacts/{external_id}. Throws LamunError 404 `not_found` when unknown. */
  async getContact(externalId: string): Promise<Contact> {
    return (await this.req<{ contact: Contact }>('GET', '/v1/contacts/' + enc(externalId))).contact;
  }

  /** POST /v1/events → 202. Creates the contact if needed. */
  track(externalId: string, name: string, properties?: Record<string, unknown>): Promise<void> {
    const body: Record<string, unknown> = { external_id: externalId, name };
    if (properties) body.properties = properties;
    return this.req<void>('POST', '/v1/events', body);
  }

  /** GET /v1/conversations?status=&external_id= */
  async listConversations(q: { status?: 'open' | 'closed' | 'all'; externalId?: string } = {}): Promise<Conversation[]> {
    const p: string[] = [];
    if (q.status) p.push('status=' + enc(q.status));
    if (q.externalId) p.push('external_id=' + enc(q.externalId));
    const r = await this.req<{ conversations: Conversation[] }>('GET', '/v1/conversations' + (p.length ? '?' + p.join('&') : ''));
    return r.conversations || [];
  }

  /** POST /v1/conversations: starts a conversation with a contact, as a bot. */
  startConversation(input: BotMessageInput & { externalId: string }): Promise<{ conversation: Conversation; message: Message }> {
    const body: Record<string, unknown> = { external_id: input.externalId, body: input.body, client_id: input.clientId || newClientId() };
    if (input.authorName) body.author_name = input.authorName;
    return this.req('POST', '/v1/conversations', body);
  }

  /** GET /v1/conversations/{id}/messages */
  async messages(conversationId: string, q: { after?: number; before?: number; limit?: number } = {}): Promise<Message[]> {
    const p: string[] = [];
    for (const k of ['after', 'before', 'limit'] as const) if (q[k] != null) p.push(k + '=' + q[k]);
    const r = await this.req<{ messages: Message[] }>('GET', '/v1/conversations/' + enc(conversationId) + '/messages' + (p.length ? '?' + p.join('&') : ''));
    return r.messages || [];
  }

  /** POST /v1/conversations/{id}/messages: replies as a bot. */
  async reply(conversationId: string, input: BotMessageInput | string): Promise<Message> {
    const i = typeof input === 'string' ? { body: input } : input;
    const body: Record<string, unknown> = { body: i.body, client_id: i.clientId || newClientId() };
    if (i.authorName) body.author_name = i.authorName;
    return (await this.req<{ message: Message }>('POST', '/v1/conversations/' + enc(conversationId) + '/messages', body)).message;
  }

  /** PATCH /v1/conversations/{id} `{status}`. */
  async setStatus(conversationId: string, status: 'open' | 'closed'): Promise<Conversation> {
    return (await this.req<{ conversation: Conversation }>('PATCH', '/v1/conversations/' + enc(conversationId), { status })).conversation;
  }
}

export type { Contact, Conversation, Message };
