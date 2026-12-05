import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ServerClient, userHash, verifyWebhook } from '../src/server';
import { json, mockFetch } from './helpers';

describe('userHash', () => {
  it('matches hex(HMAC-SHA256("sk","u1")) from node:crypto', () => {
    const want = createHmac('sha256', 'sk').update('u1').digest('hex');
    expect(userHash('sk', 'u1')).toBe(want);
    expect(want).toMatch(/^[0-9a-f]{64}$/);
  });

  it('matches the RFC 4231 test case 2 vector', () => {
    expect(userHash('Jefe', 'what do ya want for nothing?')).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  });

  it('hashes UTF-8 ids', () => {
    expect(userHash('sk_live_x', 'pengguna-ñ')).toBe(createHmac('sha256', 'sk_live_x').update(Buffer.from('pengguna-ñ', 'utf8')).digest('hex'));
  });
});

describe('verifyWebhook', () => {
  const secret = 'whsec_' + 'ab'.repeat(24);
  const body = '{"type":"message.created","app_id":"app_1","created_at":"2026-12-05T00:00:00Z","data":{"id":"m1"}}';
  const t = 1764892800;
  const sign = (ts: number, b = body, s = secret) => createHmac('sha256', s).update(`${ts}.${b}`).digest('hex');
  const header = `t=${t},v1=${sign(t)}`;

  it('accepts a valid signature (string and Buffer bodies)', () => {
    expect(verifyWebhook(body, header, secret, { now: t })).toBe(true);
    expect(verifyWebhook(Buffer.from(body), header, secret, { now: t + 299 })).toBe(true);
  });

  it('matches the backend Sign() layout: HMAC(secret, "<t>.<raw body>")', () => {
    // Fixed vector computed independently for t=1700000000, body {"a":1}, secret "whsec".
    const v = createHmac('sha256', 'whsec').update('1700000000.{"a":1}').digest('hex');
    expect(verifyWebhook('{"a":1}', `t=1700000000,v1=${v}`, 'whsec', { now: 1700000000 })).toBe(true);
  });

  it('rejects tampered bodies, wrong secrets and malformed headers', () => {
    expect(verifyWebhook(body + ' ', header, secret, { now: t })).toBe(false);
    expect(verifyWebhook(body, header, secret + '0', { now: t })).toBe(false);
    expect(verifyWebhook(body, `t=${t}`, secret, { now: t })).toBe(false);
    expect(verifyWebhook(body, `v1=${sign(t)}`, secret, { now: t })).toBe(false);
    expect(verifyWebhook(body, `t=${t},v1=zz`, secret, { now: t })).toBe(false);
    expect(verifyWebhook(body, '', secret, { now: t })).toBe(false);
    expect(verifyWebhook(body, undefined, secret, { now: t })).toBe(false);
  });

  it('enforces the timestamp tolerance (default 300 s), 0 disables it', () => {
    expect(verifyWebhook(body, header, secret, { now: t + 301 })).toBe(false);
    expect(verifyWebhook(body, header, secret, { now: t - 301 })).toBe(false);
    expect(verifyWebhook(body, header, secret, { now: t + 3600, toleranceSec: 3600 })).toBe(true);
    expect(verifyWebhook(body, header, secret, { now: t + 99999, toleranceSec: 0 })).toBe(true);
  });

  it('accepts any matching v1 among several (secret rotation)', () => {
    const h = `t=${t},v1=${'0'.repeat(64)},v1=${sign(t)}`;
    expect(verifyWebhook(body, h, secret, { now: t })).toBe(true);
  });
});

describe('ServerClient', () => {
  const sk = 'sk_live_0123456789abcdef_' + 'a'.repeat(48);

  it('sends the secret key and maps camelCase input to the API body', async () => {
    const { fetch, calls } = mockFetch((r) => {
      if (r.path === '/v1/contacts') return json(200, { contact: { id: 'ct_1', external_id: 'u1' } });
      if (r.path === '/v1/events') return json(202);
      if (r.path.startsWith('/v1/conversations?')) return json(200, { conversations: [{ id: 'cv_1' }] });
      if (r.path === '/v1/conversations') return json(201, { conversation: { id: 'cv_2' }, message: { id: 'm1' } });
      if (r.path === '/v1/conversations/cv_2/messages') return json(201, { message: { id: 'm2' } });
      if (r.path === '/v1/conversations/cv_2') return json(200, { conversation: { id: 'cv_2', status: 'closed' } });
      if (r.path === '/v1/contacts/u%2F1') return json(200, { contact: { id: 'ct_1' } });
      return json(404, { error: 'not_found', message: 'resource not found' });
    });
    const c = new ServerClient({ secretKey: sk, baseUrl: 'https://crm.test/', fetch });

    expect((await c.upsertContact({ externalId: 'u1', name: 'Sari', attributes: { plan: 'pro' } })).id).toBe('ct_1');
    expect(calls[0]).toMatchObject({ method: 'POST', url: 'https://crm.test/v1/contacts', body: { external_id: 'u1', name: 'Sari', attributes: { plan: 'pro' } } });
    expect(calls[0].headers.authorization).toBe('Bearer ' + sk);

    await c.getContact('u/1');
    expect(await c.track('u1', 'checkout', { total: 1 })).toBeUndefined();
    expect(calls[2].body).toEqual({ external_id: 'u1', name: 'checkout', properties: { total: 1 } });
    expect(await c.listConversations({ status: 'open', externalId: 'u1' })).toEqual([{ id: 'cv_1' }]);
    expect(calls[3].path).toBe('/v1/conversations?status=open&external_id=u1');

    await c.startConversation({ externalId: 'u1', body: 'Halo', authorName: 'Bot' });
    expect(calls[4].body).toMatchObject({ external_id: 'u1', body: 'Halo', author_name: 'Bot' });
    expect(calls[4].body.client_id).toMatch(/^[A-Za-z0-9_.:-]{1,64}$/);

    await c.reply('cv_2', { body: 'Terima kasih', clientId: 'order-7' });
    expect(calls[5].body).toEqual({ body: 'Terima kasih', client_id: 'order-7' });
    expect((await c.setStatus('cv_2', 'closed')).status).toBe('closed');
    expect(calls[6]).toMatchObject({ method: 'PATCH', body: { status: 'closed' } });
  });

  it('throws LamunError with status and code', async () => {
    const { fetch } = mockFetch(() => json(401, { error: 'invalid_key', message: 'invalid secret key' }));
    const c = new ServerClient({ secretKey: sk, fetch });
    await expect(c.getContact('x')).rejects.toMatchObject({ name: 'LamunError', status: 401, code: 'invalid_key' });
  });
});
