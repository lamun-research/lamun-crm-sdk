import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const kb = (n) => (n / 1024).toFixed(2) + ' KB';
for (const f of ['dist/widget.js', 'dist/chat.html', 'dist/lib/index.js', 'dist/lib/widget.js', 'dist/lib/server.js']) {
  const b = readFileSync(new URL('../' + f, import.meta.url));
  console.log(`${f.padEnd(22)} ${kb(b.length).padStart(10)}  gzip ${kb(gzipSync(b, { level: 9 }).length)}`);
}
