type Child = Node | string | null | undefined | false;

/** Tiny element builder. Strings become text nodes (never parsed as HTML). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, unknown> | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k[0] === 'o' && k[1] === 'n') el.addEventListener(k.slice(2), v as EventListener);
      else if (k === 'class') el.className = String(v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

export function append(el: Node, children: Child[]) {
  for (const c of children) if (c != null && c !== false) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
}

const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi;

/**
 * Message text as DOM: text nodes only, with http(s) URLs turned into safe links.
 * Trailing punctuation (and an unbalanced closing paren) stays outside the link.
 */
export function linkify(text: string): DocumentFragment {
  const frag = document.createDocumentFragment();
  let last = 0;
  text.replace(URL_RE, (m: string, at: number) => {
    let url = m;
    for (;;) {
      const c = url[url.length - 1];
      if (/[.,;:!?'"\]}]/.test(c) || (c === ')' && url.split('(').length <= url.split(')').length - 1)) url = url.slice(0, -1);
      else break;
    }
    if (at > last) frag.appendChild(document.createTextNode(text.slice(last, at)));
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = url;
    frag.appendChild(a);
    last = at + url.length;
    return m;
  });
  if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
  return frag;
}

const SVG = 'http://www.w3.org/2000/svg';

/** Inline 24×24 stroke icon from a path `d`. */
export function icon(d: string): SVGSVGElement {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', d);
  s.appendChild(p);
  return s;
}

export const ICONS = {
  chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z',
  close: 'M6 6l12 12M18 6L6 18',
  back: 'M15 18l-6-6 6-6',
  send: 'M4 12l16-8-6 16-2-7-8-1z',
};
