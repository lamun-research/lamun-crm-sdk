import { createClient, type ClientOptions } from './client';
import { mountWidget, type WidgetHandle, type WidgetOptions } from './widget';

type Args = ArrayLike<unknown>;
type Fn = (...a: any[]) => any;

export interface LamunCRMGlobal {
  (method: string, ...args: unknown[]): unknown;
  boot(opts: WidgetOptions): void;
  identify: WidgetHandle['identify'];
  setContact: WidgetHandle['setContact'];
  track: WidgetHandle['track'];
  open(): void;
  close(): void;
  toggle(): void;
  shutdown(): void;
  unreadCount(): number;
  /** Resume with a visitor token created by the host app (hosted chat page). */
  setToken(token: string): Promise<unknown>;
  q?: Args[];
  loaded?: boolean;
}

/** Drops undefined values so they do not override defaults when spread. */
const defined = <T extends object>(o: T): Partial<T> => {
  const r: Partial<T> = {};
  for (const k in o) if (o[k] !== undefined) r[k] = o[k];
  return r;
};

const warn = (e: unknown) => typeof console !== 'undefined' && console.warn('[Lamun CRM]', e);

/**
 * Installs `window.LamunCRM`: replays calls queued by the snippet stub
 * (`LamunCRM('identify', …)` before widget.js loaded) and auto-mounts from
 * the script tag's data attributes.
 */
export function install(win: any = window, extra: Partial<ClientOptions> = {}): LamunCRMGlobal {
  const prev = win.LamunCRM;
  if (prev && prev.loaded) return prev;
  const doc: Document = win.document;
  const queue: Args[] = (prev && prev.q) || [];
  let widget: WidgetHandle | null = null;
  let waiting: (() => void)[] = []; // calls made before boot

  const later = (fn: () => unknown) =>
    new Promise<any>((resolve, reject) => waiting.push(() => Promise.resolve().then(fn).then(resolve, reject)));
  const withWidget = (fn: (w: WidgetHandle) => unknown): any => (widget ? fn(widget) : later(() => widget && fn(widget)));

  const boot = (opts: WidgetOptions) => {
    if (widget) return;
    if (!opts || !(opts.appKey || opts.client)) return warn('boot needs an appKey');
    const client = opts.client || createClient({ ...extra, ...opts.clientOptions, appKey: opts.appKey as string, ...defined({ baseUrl: opts.baseUrl, storage: opts.storage }) });
    // identify() before mounting so the first session is already the verified one
    const q = waiting;
    waiting = [];
    const ids = pre.splice(0);
    for (const u of ids) client.identify(u).catch(warn);
    const go = () => {
      widget = mountWidget({ ...opts, client });
      for (const f of q) f();
    };
    if (doc.body) go();
    else doc.addEventListener('DOMContentLoaded', go);
  };

  const pre: any[] = []; // identify calls that arrived before boot
  const api = {
    boot,
    identify: (u: any) => {
      if (widget) return widget.identify(u);
      pre.push(u);
      return later(() => widget && widget.client.session());
    },
    setContact: (f: { name?: string; email?: string; phone?: string }) => withWidget((w) => w.setContact(f)),
    track: (n: string, p?: Record<string, unknown>) => withWidget((w) => w.track(n, p)),
    open: () => void withWidget((w) => w.open()),
    close: () => void withWidget((w) => w.close()),
    toggle: () => void withWidget((w) => w.toggle()),
    setToken: (tk: string) => withWidget((w) => w.client.setToken(tk)),
    unreadCount: () => (widget ? widget.unreadCount() : 0),
    shutdown: () => {
      if (widget) widget.shutdown({ logout: true });
      widget = null;
      waiting = [];
    },
  };

  const g = function (method: string, ...args: unknown[]) {
    const f = (api as Record<string, Fn>)[method];
    if (typeof f !== 'function') return warn('unknown method ' + method);
    const r = f(...args);
    if (r && typeof r.catch === 'function') r.catch(warn);
    return r;
  } as LamunCRMGlobal;
  Object.assign(g, api, { loaded: true });
  win.LamunCRM = g;

  // replay queued calls in order; boot first if the script tag carries the key
  const script: HTMLScriptElement | null = doc.currentScript as HTMLScriptElement | null || doc.querySelector('script[data-app-key]');
  const d = script ? script.dataset : {};
  const replay = () => {
    for (const a of queue) g(...(Array.prototype.slice.call(a) as [string, ...unknown[]]));
    if (d.appKey) boot({ appKey: d.appKey, baseUrl: d.baseUrl, locale: d.locale === 'en' ? 'en' : 'id', open: d.open === 'true' });
  };
  replay();
  return g;
}
