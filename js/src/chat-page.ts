// Hosted chat page (https://crm.lamun.id/chat.html) for mobile / desktop SDK web views.
// Kept free of runtime imports: it is inlined into chat.html and only queues calls for
// /widget.js, which is loaded afterwards.
import type { WidgetOptions } from './widget';

export type BridgeMessage = { type: 'ready' | 'session_expired' | 'close' } | { type: 'unread'; count: number };

/** The host app's message channel (Flutter/Android `LamunCRMBridge`, iOS WKScriptMessageHandler), if any. */
export function bridgeOf(win: any): ((json: string) => void) | null {
  const b = win.LamunCRMBridge;
  if (b && typeof b.postMessage === 'function') return (s) => b.postMessage(s);
  const w = win.webkit && win.webkit.messageHandlers && win.webkit.messageHandlers.LamunCRMBridge;
  if (w && typeof w.postMessage === 'function') return (s) => w.postMessage(s);
  return null;
}

/**
 * Reads `#app_key=…&token=…&locale=…` once, removes it from the URL and queues a page-mode
 * boot with the seeded token. Returns false (and shows a short error) when the fragment is
 * missing or malformed; the caller then does not load widget.js.
 */
export function startChatPage(win: any = window): boolean {
  const loc = win.location;
  const p = new URLSearchParams(String(loc.hash || '').slice(1));
  if (loc.hash) win.history.replaceState(null, '', loc.pathname + loc.search);
  const appKey = p.get('app_key') || '';
  const token = p.get('token') || '';
  const en = p.get('locale') === 'en';
  const doc: Document = win.document;
  doc.documentElement.lang = en ? 'en' : 'id';
  const post = (m: BridgeMessage) => {
    const f = bridgeOf(win);
    if (f) {
      try {
        f(JSON.stringify(m));
      } catch {
        /* host channel gone */
      }
    }
  };
  // same queue stub as the website snippet: calls made before widget.js loads are replayed
  const g = (win.LamunCRM =
    win.LamunCRM ||
    function () {
      // eslint-disable-next-line prefer-rest-params
      (g.q = g.q || []).push(arguments);
    });
  const el = doc.getElementById('lc-msg');
  const ok = /^pk_\w{8,}$/.test(appKey) && /^vt_[\w.~-]{8,500}$/.test(token);
  if (el) el.textContent = ok ? (en ? 'Loading…' : 'Memuat…') : en ? 'Chat session not found. Open it again from the app.' : 'Sesi chat tidak ditemukan. Buka lagi dari aplikasi.';
  if (!ok) return false;
  const opts: WidgetOptions = {
    appKey,
    baseUrl: loc.origin,
    locale: en ? 'en' : 'id',
    mode: 'page',
    clientOptions: { token, onSessionExpired: () => post({ type: 'session_expired' }) },
    onReady: () => post({ type: 'ready' }),
    onUnreadChange: (count) => post({ type: 'unread', count }),
    onClose: bridgeOf(win) ? () => post({ type: 'close' }) : undefined,
  };
  g('boot', opts);
  return true;
}
