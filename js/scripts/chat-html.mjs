// Builds dist/chat.html: a static page with one small inline script (src/chat-entry.ts)
// that loads /widget.js from the same origin in page mode. A CSP pins that inline script by hash.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = await build({
  root,
  configFile: false,
  logLevel: 'warn',
  esbuild: { legalComments: 'none' },
  build: {
    write: false,
    target: 'es2020',
    minify: 'esbuild',
    lib: { entry: 'src/chat-entry.ts', name: 'LamunCRMChat', formats: ['iife'], fileName: () => 'chat.js' },
  },
});
const code = (Array.isArray(out) ? out[0] : out).output[0].code.trim();
if (code.includes('</script')) throw new Error('inline script contains </script');
const hash = createHash('sha256').update(code).digest('base64');
const csp = [
  "default-src 'none'",
  `script-src 'self' 'sha256-${hash}'`,
  "connect-src 'self'",
  'img-src https:',
  'media-src https:',
  "style-src 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const html = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<title>Chat</title>
<style>html,body{margin:0;height:100%;background:#f9fafb;color:#374151;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}#lc-msg{margin:0;display:flex;height:100%;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;text-align:center}</style>
</head>
<body>
<p id="lc-msg" role="status">Memuat…</p>
<script>${code}</script>
</body>
</html>
`;
writeFileSync(new URL('../dist/chat.html', import.meta.url), html);
