// Inline script of dist/chat.html (built by scripts/chat-html.mjs).
import { startChatPage } from './chat-page';

if (startChatPage(window)) {
  const s = document.createElement('script');
  s.src = '/widget.js';
  document.body.appendChild(s);
}
