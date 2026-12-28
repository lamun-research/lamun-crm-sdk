import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient, LamunError, memoryStorage } from '../src';
import { accepted, checkFile, guessKind, humanSize, safeUrl, uploadError } from '../src/widget/attach';
import { attStrings } from '../src/widget/i18n';
import { APP_KEY, json, mockFetch, sessionBody } from './helpers';

const BASE = 'https://crm.test';
const ATT = { id: 'att_000000000000000000000001', name: 'shot.png', content_type: 'image/png', kind: 'image', size: 3, url: BASE + '/v1/files/att_1?exp=1&sig=x' };

function backend(upload: (n: number) => Response) {
  let sessions = 0;
  let uploads = 0;
  const m = mockFetch((r) => {
    if (r.path === '/v1/widget/session' && r.method === 'POST') return json(201, sessionBody(++sessions));
    if (r.path.startsWith('/v1/widget/attachments')) return upload(++uploads);
    if (r.path === '/v1/widget/conversations' && r.method === 'POST')
      return json(201, { conversation: { id: 'cv_1', contact_id: 'ct_1' }, message: { id: 'm1', body: r.body.body, attachments: [ATT] } });
    if (r.path === '/v1/widget/conversations/cv_1/messages') return json(201, { message: { id: 'm2', body: r.body.body } });
    return json(404, { error: 'not_found' });
  });
  return m;
}

describe('client.uploadAttachment', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('posts the raw bytes with the visitor token and returns the attachment', async () => {
    const b = backend(() => json(201, { attachment: ATT }));
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    const progress = vi.fn();
    const file = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const a = await c.uploadAttachment(file, 'shot one.png', { onProgress: progress });
    expect(a).toEqual(ATT);
    const up = b.calls.find((r) => r.path.startsWith('/v1/widget/attachments'))!;
    expect(up.method).toBe('POST');
    expect(up.path).toBe('/v1/widget/attachments?name=shot%20one.png');
    expect(up.headers.authorization).toBe('Bearer vt_token1');
    expect(up.headers['content-type']).toBe('application/octet-stream');
    expect(up.body).toBe(file);
    expect(progress).toHaveBeenCalledWith(3, 3);
  });

  it('uses the File name when none is given and renews an expired session once', async () => {
    const b = backend((n) => (n === 1 ? json(401, { error: 'session_expired' }) : json(201, { attachment: ATT })));
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    await c.uploadAttachment(new File(['abc'], 'report.pdf', { type: 'application/pdf' }));
    const ups = b.calls.filter((r) => r.path.startsWith('/v1/widget/attachments'));
    expect(ups.map((r) => r.headers.authorization)).toEqual(['Bearer vt_token1', 'Bearer vt_token2']);
    expect(ups[1].path).toBe('/v1/widget/attachments?name=report.pdf');
  });

  it('maps API errors with their details', async () => {
    const b = backend(() => json(413, { error: 'too_large', message: 'too large', kind: 'image', limit: 10000000 }));
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    const err = (await c.uploadAttachment(new Blob(['x']), 'a.png').catch((e) => e)) as LamunError;
    expect(err).toBeInstanceOf(LamunError);
    expect(err.status).toBe(413);
    expect(err.code).toBe('too_large');
    expect(err.details).toMatchObject({ kind: 'image', limit: 10000000 });
    expect(err.retryable).toBe(false);
    for (const [status, code] of [
      [415, 'unsupported_type'],
      [429, 'rate_limited'],
      [429, 'quota_exceeded'],
      [503, 'attachments_unavailable'],
    ] as const) {
      const c2 = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: backend(() => json(status, { error: code })).fetch });
      expect(((await c2.uploadAttachment(new Blob(['x']), 'a').catch((e) => e)) as LamunError).code).toBe(code);
    }
  });

  it('uses XMLHttpRequest for upload progress in browsers and can be aborted', async () => {
    const b = backend(() => json(201, { attachment: ATT }));
    vi.stubGlobal('fetch', b.fetch);
    const sent: any[] = [];
    class FakeXHR {
      upload: { onprogress?: (e: any) => void } = {};
      headers: Record<string, string> = {};
      status = 0;
      responseText = '';
      onload?: () => void;
      onerror?: () => void;
      onabort?: () => void;
      method = '';
      url = '';
      open(m: string, u: string) {
        this.method = m;
        this.url = u;
      }
      setRequestHeader(k: string, v: string) {
        this.headers[k] = v;
      }
      send(body: unknown) {
        sent.push({ xhr: this, body });
        if (this.url.includes('slow')) return; // stays open until abort()
        setTimeout(() => {
          this.upload.onprogress?.({ loaded: 1, total: 2, lengthComputable: true });
          this.upload.onprogress?.({ loaded: 2, total: 2, lengthComputable: true });
          this.status = 201;
          this.responseText = JSON.stringify({ attachment: ATT });
          this.onload?.();
        });
      }
      abort() {
        this.onabort?.();
      }
    }
    vi.stubGlobal('XMLHttpRequest', FakeXHR);
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage() });
    const progress: number[] = [];
    const a = await c.uploadAttachment(new Blob(['ab']), 'x.png', { onProgress: (l, t) => progress.push(l / t) });
    expect(a.id).toBe(ATT.id);
    expect(progress).toEqual([0.5, 1]);
    expect(sent[0].xhr.method).toBe('POST');
    expect(sent[0].xhr.url).toBe(BASE + '/v1/widget/attachments?name=x.png');
    expect(sent[0].xhr.headers.Authorization).toBe('Bearer vt_token1');
    expect(sent[0].xhr.headers['Content-Type']).toBe('application/octet-stream');

    const ctrl = new AbortController();
    const p = c.uploadAttachment(new Blob(['ab']), 'slow.png', { signal: ctrl.signal });
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    ctrl.abort();
    expect(((await p.catch((e) => e)) as LamunError).code).toBe('aborted');
  });
});

describe('sending attachments', () => {
  it('sends attachment_ids, with an empty body allowed, on start and on later messages', async () => {
    const b = backend(() => json(201, { attachment: ATT }));
    const c = createClient({ appKey: APP_KEY, baseUrl: BASE, storage: memoryStorage(), fetch: b.fetch });
    const r = await c.startConversation('', { attachmentIds: [ATT.id] });
    expect(r.message.attachments![0].kind).toBe('image');
    await c.send('cv_1', 'and this', { attachmentIds: ['att_2', 'att_3'] });
    await c.send('cv_1', 'text only');
    const posts = b.calls.filter((x) => x.method === 'POST' && x.path.startsWith('/v1/widget/conversations'));
    expect(posts[0].body).toMatchObject({ body: '', attachment_ids: [ATT.id] });
    expect(posts[1].body).toMatchObject({ body: 'and this', attachment_ids: ['att_2', 'att_3'] });
    expect('attachment_ids' in posts[2].body).toBe(false);
  });
});

describe('attachment helpers', () => {
  const L = { max_files: 5, image_bytes: 10e6, video_bytes: 50e6, file_bytes: 20e6, accept: 'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime,.pdf,.txt,.csv,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx' };
  const s = attStrings('en');
  const f = (name: string, type: string, size: number) => ({ name, type, size }) as unknown as File;

  it('guesses kinds, matches the accept list and formats sizes', () => {
    expect(guessKind({ type: 'image/png' })).toBe('image');
    expect(guessKind({ type: '', name: 'clip.MOV' })).toBe('video');
    expect(guessKind({ type: 'application/pdf', name: 'a.pdf' })).toBe('file');
    expect(accepted({ type: 'text/csv', name: 'data.csv' }, L.accept)).toBe(true);
    expect(accepted({ type: 'image/svg+xml', name: 'x.svg' }, L.accept)).toBe(false);
    expect(accepted({ type: 'application/x-msdownload', name: 'setup.exe' }, L.accept)).toBe(false);
    expect(humanSize(999)).toBe('999 B');
    expect(humanSize(12_300)).toBe('12 KB');
    expect(humanSize(1_250_000)).toBe('1.3 MB');
    expect(humanSize(50_000_000)).toBe('50 MB');
  });

  it('checks count, type and size per kind before uploading', () => {
    expect(checkFile(f('a.png', 'image/png', 10e6), L, 0, s)).toBe('');
    expect(checkFile(f('a.png', 'image/png', 10e6 + 1), L, 0, s)).toBe('File is too large (max 10 MB).');
    expect(checkFile(f('v.mp4', 'video/mp4', 40e6), L, 0, s)).toBe('');
    expect(checkFile(f('d.pdf', 'application/pdf', 20e6 + 1), L, 0, s)).toBe('File is too large (max 20 MB).');
    expect(checkFile(f('x.html', 'text/html', 10), L, 0, s)).toBe('This file type is not supported.');
    expect(checkFile(f('a.png', 'image/png', 10), L, 5, s)).toBe('You can attach up to 5 files per message.');
  });

  it('turns API errors into localized text without em dashes', () => {
    const id = attStrings('id-ID');
    expect(uploadError(new LamunError(413, 'too_large', '', { kind: 'video', limit: 50e6 }), id, L, 'video')).toBe('File terlalu besar (maks. 50 MB).');
    expect(uploadError(new LamunError(415, 'unsupported_type'), attStrings('pt-BR'), L, 'file')).toBe('Este tipo de arquivo não é aceito.');
    expect(uploadError(new LamunError(429, 'quota_exceeded'), s, L, 'file')).toBe('Upload limit for today reached.');
    expect(uploadError(new LamunError(0, 'network_error'), s, L, 'file')).toBe('Upload failed.');
    for (const lang of ['en', 'id', 'pt']) expect(JSON.stringify(attStrings(lang))).not.toContain('\u2014');
  });

  it('only uses https (or localhost) URLs', () => {
    expect(safeUrl('https://crm.lamun.id/v1/files/att_1?exp=1&sig=a')).toBeTruthy();
    expect(safeUrl('http://localhost:5173/v1/files/x')).toBeTruthy();
    expect(safeUrl('javascript:alert(1)')).toBe('');
    expect(safeUrl('http://evil.example/x')).toBe('');
  });
});
