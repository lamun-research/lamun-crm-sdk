import { LamunError } from '../errors';
import type { Attachment, AttachmentLimits } from '../types';
import { h, icon } from './dom';
import type { AttStrings } from './i18n';

export type Kind = Attachment['kind'];

const IMAGE = /^image\/(png|jpeg|webp|gif)$/;
const VIDEO = /^video\/(mp4|webm|quicktime)$/;

const ext = (name: string) => {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i).toLowerCase() : '';
};

/** Kind of a local file, from its MIME type, else its extension (the server decides from the bytes). */
export function guessKind(f: { type?: string; name?: string }): Kind {
  const t = String(f.type || '').toLowerCase();
  if (IMAGE.test(t)) return 'image';
  if (VIDEO.test(t)) return 'video';
  const e = ext(String(f.name || ''));
  if (/^\.(png|jpe?g|webp|gif)$/.test(e)) return 'image';
  if (/^\.(mp4|webm|mov)$/.test(e)) return 'video';
  return 'file';
}

/** Max bytes of a kind. */
export const limitOf = (l: AttachmentLimits, k: Kind) => (k === 'image' ? l.image_bytes : k === 'video' ? l.video_bytes : l.file_bytes);

/** `<input accept>` match: MIME type or extension in the app's list. */
export function accepted(f: { type?: string; name?: string }, accept: string): boolean {
  const list = String(accept || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!list.length) return true;
  const t = String(f.type || '').toLowerCase();
  const e = ext(String(f.name || ''));
  return (!!t && list.indexOf(t) >= 0) || (!!e && list.indexOf(e) >= 0);
}

/** 1 234 567 → "1.2 MB" (decimal units, like the server's limits). */
export function humanSize(n: number): string {
  if (!(n >= 0)) return '';
  if (n < 1000) return n + ' B';
  if (n < 1e6) return Math.round(n / 1e3) + ' KB';
  const mb = n / 1e6;
  return (mb < 10 ? Math.round(mb * 10) / 10 : Math.round(mb)) + ' MB';
}

/** Client-side check before uploading; returns the error text or ''. */
export function checkFile(f: Blob & { name?: string }, l: AttachmentLimits, count: number, s: AttStrings): string {
  if (count >= l.max_files) return s.tooMany.replace('{n}', String(l.max_files));
  if (!accepted(f, l.accept)) return s.type;
  const max = limitOf(l, guessKind(f));
  if (f.size > max) return s.tooLarge.replace('{max}', humanSize(max));
  if (!f.size) return s.failed;
  return '';
}

/** Visitor-facing text for a failed upload. */
export function uploadError(e: unknown, s: AttStrings, l: AttachmentLimits | null, kind: Kind): string {
  const code = e instanceof LamunError ? e.code : '';
  if (code === 'too_large') {
    const d = (e as LamunError).details || {};
    const max = typeof d.limit === 'number' ? d.limit : l ? limitOf(l, (d.kind as Kind) || kind) : 0;
    return max ? s.tooLarge.replace('{max}', humanSize(max)) : s.failed;
  }
  if (code === 'unsupported_type') return s.type;
  if (code === 'rate_limited') return s.rate;
  if (code === 'quota_exceeded') return s.quota;
  if (code === 'attachments_unavailable') return s.unavailable;
  return s.failed;
}

/** Only https URLs (and http on localhost for development) are put into src/href. */
export const safeUrl = (u: unknown) =>
  typeof u === 'string' && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/)[^\s"'<>\\]+$/i.test(u) ? u : '';

export const CLIP = 'M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9';
const FILE = 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5';

export interface AttHandlers {
  /** An image thumbnail was activated. */
  open(a: Attachment, from: HTMLElement): void;
  /** An image failed to load (expired signed URL). */
  broken(a: Attachment): void;
}

/**
 * Attachments of one message: image thumbnails (buttons that open the lightbox), inline video
 * players and file cards. Entries without a URL (still uploading) render as plain cards.
 */
export function attsEl(list: Attachment[], s: AttStrings, on: AttHandlers): HTMLElement {
  const box = h('div', { class: 'am' });
  for (const a of list) {
    const url = safeUrl(a.url);
    const size = humanSize(a.size);
    if (a.kind === 'image' && url) {
      const img = h('img', { src: safeUrl(a.thumb_url) || url, alt: a.name, loading: 'lazy', referrerpolicy: 'no-referrer' });
      if (a.width && a.height) (img.setAttribute('width', String(a.width)), img.setAttribute('height', String(a.height)));
      img.addEventListener('error', () => on.broken(a));
      const b = h('button', { class: 'thumb', type: 'button', 'aria-label': s.open + ': ' + a.name }, img);
      b.addEventListener('click', () => on.open(a, b));
      box.appendChild(b);
    } else if (a.kind === 'video' && url) {
      box.appendChild(h('video', { class: 'vid', src: url, controls: true, preload: 'metadata', playsinline: true, 'aria-label': a.name }));
    } else if (url) {
      box.appendChild(
        h(
          'a',
          { class: 'file', href: url, target: '_blank', rel: 'noopener noreferrer', download: a.name, title: s.download + ': ' + a.name },
          icon(FILE),
          h('span', { class: 'fn' }, a.name),
          h('span', { class: 'fs' }, size),
          h('span', { class: 'sr' }, s.download),
        ),
      );
    } else {
      box.appendChild(h('span', { class: 'file' }, icon(FILE), h('span', { class: 'fn' }, a.name), h('span', { class: 'fs' }, size)));
    }
  }
  return box;
}

/** Image files from a paste or drop (`DataTransfer`), any files for drop. */
export function filesOf(dt: DataTransfer | null | undefined, imagesOnly: boolean): File[] {
  const out: File[] = [];
  if (!dt) return out;
  if (dt.items && dt.items.length) {
    for (let i = 0; i < dt.items.length; i++) {
      const it = dt.items[i];
      if (it.kind !== 'file' || (imagesOnly && !/^image\//.test(it.type))) continue;
      const f = it.getAsFile();
      if (f) out.push(f);
    }
    if (out.length || imagesOnly) return out;
  }
  const fl = dt.files;
  if (fl) for (let i = 0; i < fl.length; i++) if (!imagesOnly || /^image\//.test(fl[i].type)) out.push(fl[i]);
  return out;
}
