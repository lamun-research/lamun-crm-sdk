# @lamun.my.id/crm-js

SDK JavaScript untuk **Lamun CRM**: widget chat yang bisa ditempel di situs mana pun, klien
headless untuk browser/web seluler, dan helper server untuk Node.js.

| Entry | Untuk | Isi |
|---|---|---|
| `https://crm.lamun.id/widget.js` | Tag `<script>` di situs | Widget siap pakai + `window.LamunCRM` |
| `@lamun.my.id/crm-js` | Browser / web seluler | `createClient()` (headless, tanpa UI) |
| `@lamun.my.id/crm-js/widget` | Aplikasi yang memakai bundler | `mountWidget()` |
| `@lamun.my.id/crm-js/server` | Server Node.js 18+ | `userHash()`, `verifyWebhook()`, `ServerClient` |

Tanpa dependensi runtime. Kontrak HTTP lengkap ada di `lamun-crm-backend/docs/API.md`.

## Kunci

| Kunci | Bentuk | Boleh ada di |
|---|---|---|
| Publishable key | `pk_live_…` | Publik: HTML situs, aplikasi seluler |
| Secret key | `sk_live_…` | **Hanya server Anda.** Untuk `user_hash` dan API server |
| Webhook signing secret | `whsec_…` | **Hanya server Anda.** Untuk memverifikasi webhook |

Jangan pernah menaruh secret key atau `whsec_` di kode browser.

## Instalasi

### Lewat tag script (paling cepat)

Tempel sebelum `</body>`:

```html
<script>
  window.LamunCRM = window.LamunCRM || function () { (LamunCRM.q = LamunCRM.q || []).push(arguments) };
</script>
<script src="https://crm.lamun.id/widget.js" data-app-key="pk_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" async></script>
```

Baris pertama adalah *stub antrean*: panggilan `LamunCRM(...)` yang terjadi sebelum `widget.js`
selesai dimuat disimpan lalu dijalankan ulang sesuai urutan setelah widget siap. Setelah dimuat,
`window.LamunCRM` bisa dipanggil dengan dua gaya:

```js
LamunCRM('track', 'lihat_produk', { sku: 'KAOS-01' });   // gaya antrean, aman kapan pun
LamunCRM.track('lihat_produk', { sku: 'KAOS-01' });      // gaya method, setelah widget.js dimuat
```

Atribut tag script:

| Atribut | Wajib | Keterangan |
|---|---|---|
| `data-app-key` | ya* | Publishable key. *Tanpa atribut ini, panggil `LamunCRM('boot', { appKey })` sendiri |
| `data-locale` | tidak | `id` (bawaan) atau `en` |
| `data-base-url` | tidak | Bawaan `https://crm.lamun.id` (ganti untuk staging) |
| `data-open` | tidak | `true` untuk langsung membuka panel |

Method `window.LamunCRM`:

| Method | Keterangan |
|---|---|
| `boot({ appKey, locale?, baseUrl? })` | Memasang widget jika tag script tidak punya `data-app-key` |
| `identify({ id, userHash, name?, email?, phone?, attributes? })` | Mengaitkan pengunjung dengan user Anda (lihat di bawah). Mengembalikan Promise |
| `track(nama, properti?)` | Mencatat event untuk pengunjung saat ini |
| `open()` / `close()` / `toggle()` | Membuka/menutup panel |
| `unreadCount()` | Jumlah pesan belum dibaca |
| `shutdown()` | Melepas widget **dan menghapus sesi** (token + `anon_id` baru). Panggil saat user logout |

### Lewat npm

```bash
npm install @lamun.my.id/crm-js
```

> Paket belum dipublikasikan ke npm. Sampai saat itu, pasang dari folder lokal:
> `npm install ../lamun-crm-sdk/js` (jalankan `npm run build` di folder ini lebih dulu).

```js
import { mountWidget } from '@lamun.my.id/crm-js/widget';

const widget = mountWidget({ appKey: 'pk_live_…', locale: 'id' });
widget.open();
```

## Identifikasi user (`user_hash`)

Tanpa `identify`, pengunjung dianggap anonim (riwayatnya disimpan per browser lewat `anon_id`).
Untuk menghubungkan chat dengan akun di sistem Anda, server Anda harus menjamin identitas user
dengan **`user_hash`**:

```
user_hash = hex(HMAC-SHA256(kunci = secret key, pesan = id user))
```

`user_hash` **wajib dihitung di server**, lalu dikirim ke halaman. Jika id dan hash tidak cocok,
sesi ditolak (`401 identity_invalid`). Saat identify berhasil, riwayat anonim pengunjung di
browser itu digabung ke kontak terverifikasi.

### Node.js / Express

```js
import express from 'express';
import { userHash } from '@lamun.my.id/crm-js/server';

const app = express();

app.get('/akun', requireLogin, (req, res) => {
  res.render('akun', {
    lamunUser: {
      id: String(req.user.id),
      userHash: userHash(process.env.LAMUN_CRM_SECRET_KEY, String(req.user.id)),
      name: req.user.name,
      email: req.user.email,
    },
  });
});
```

Tanpa paket ini cukup `node:crypto`:

```js
import { createHmac } from 'node:crypto';
const hash = createHmac('sha256', process.env.LAMUN_CRM_SECRET_KEY).update(String(user.id)).digest('hex');
```

### PHP / Laravel

```php
// config/services.php
'lamun_crm' => [
    'public_key' => env('LAMUN_CRM_PUBLIC_KEY'),
    'secret_key' => env('LAMUN_CRM_SECRET_KEY'),
    'webhook_secret' => env('LAMUN_CRM_WEBHOOK_SECRET'),
],
```

```blade
{{-- resources/views/layouts/app.blade.php --}}
<script>
  window.LamunCRM = window.LamunCRM || function () { (LamunCRM.q = LamunCRM.q || []).push(arguments) };
  @auth
  LamunCRM('identify', @json([
      'id' => (string) auth()->id(),
      'userHash' => hash_hmac('sha256', (string) auth()->id(), config('services.lamun_crm.secret_key')),
      'name' => auth()->user()->name,
      'email' => auth()->user()->email,
  ]));
  @endauth
</script>
<script src="https://crm.lamun.id/widget.js" data-app-key="{{ config('services.lamun_crm.public_key') }}" async></script>
```

Saat user logout, panggil `LamunCRM('shutdown')` (misalnya di halaman setelah logout) supaya
orang berikutnya di perangkat yang sama tidak melihat percakapan user sebelumnya. Jika
`identify` dipanggil dengan id user yang berbeda dari sesi tersimpan, SDK otomatis membuang sesi
lama dan membuat `anon_id` baru.

Panggil `identify` di setiap pemuatan halaman selama user login. SDK tidak membuat sesi baru
jika id dan detailnya sama dengan sesi yang tersimpan.

App yang mengaktifkan `identity_required` menolak pengunjung anonim; widget tetap tersembunyi
sampai `identify` berhasil.

## Melacak event

Dari browser (untuk pengunjung saat ini):

```js
LamunCRM('track', 'checkout', { total: 150000, metode: 'qris' });
```

Dari server (untuk user mana pun, berdasarkan id user Anda):

```js
import { ServerClient } from '@lamun.my.id/crm-js/server';
const crm = new ServerClient({ secretKey: process.env.LAMUN_CRM_SECRET_KEY });
await crm.track('user-42', 'langganan.diperpanjang', { paket: 'pro' });
```

Nama event: `[A-Za-z0-9_.:-]`, maksimal 64 karakter. Properti: maksimal 30 kunci / 4 KiB.

## Klien headless (`createClient`)

Untuk membangun UI chat sendiri (React, Vue, Flutter web view, dll.):

```js
import { createClient, LamunError } from '@lamun.my.id/crm-js';

const crm = createClient({ appKey: 'pk_live_…' }); // baseUrl bawaan https://crm.lamun.id

await crm.identify({ id: 'user-42', userHash: hashDariServer, name: 'Sari' }); // opsional
const { contact, app } = await crm.session();      // app.settings: color, team_name, greeting, …
const list = await crm.conversations();            // maks. 30 terbaru
const { conversation, message } = await crm.startConversation('Halo, stok kaos M ada?');
await crm.send(conversation.id, 'Warna hitam ya');
const msgs = await crm.messages(conversation.id, { after: message.seq });
await crm.markRead(conversation.id);
await crm.updateContact({ email: 'sari@contoh.id' }); // hanya untuk pengunjung anonim
await crm.track('lihat_produk', { sku: 'KAOS-01' });

const stop = crm.subscribe((ev) => {
  // ev.data hanya berisi id; ambil datanya sendiri
  if (ev.type === 'message.created') refetch(ev.data.conversation_id);
  if (ev.type === 'resync' || (ev.type === 'ready' && ev.reconnected)) refetchAll();
});
// stop() untuk berhenti
crm.logout(); // buang token + buat anon_id baru
```

Perilaku penting:

- **Sesi dibuat saat dibutuhkan** (panggilan pertama), lalu `anon_id` dan token disimpan di
  `localStorage` dengan kunci `lamun_crm:<app key>:…`. Berikan `storage` sendiri (objek dengan
  `getItem/setItem/removeItem`) untuk lingkungan tanpa `localStorage`. `user_hash` mentah tidak
  pernah disimpan.
- Jika server menjawab `401 session_expired` / `session_required`, SDK membuat sesi baru sekali
  dengan `anon_id` yang sama lalu mengulang permintaan.
- `send` dan `startConversation` selalu mengirim `client_id` dan mencoba ulang otomatis (2x,
  untuk error jaringan, 5xx, 429) dengan `client_id` yang **sama**, jadi pesan tidak terkirim
  ganda. Untuk tombol "coba lagi" buatan sendiri, simpan `crm.newClientId()` dan berikan sebagai
  `{ clientId }` di setiap percobaan.
- `subscribe` memakai `fetch` streaming ke `GET /v1/widget/stream` dengan header
  `Authorization: Bearer` (bukan `EventSource`, karena `EventSource` tidak bisa mengirim header),
  reconnect otomatis dengan backoff, langsung tersambung ulang saat menerima event `reconnect`
  atau saat sesi berganti (identify/logout). Error permanen (mis. `403 origin_not_allowed`)
  menghentikan loop dan dilaporkan ke `onError`.
- Semua kegagalan dilempar sebagai `LamunError` dengan `status` (HTTP, `0` untuk jaringan) dan
  `code` (mis. `identity_invalid`, `rate_limited`, `invalid`, `not_found`).

```js
try {
  await crm.send(id, teks);
} catch (e) {
  if (e instanceof LamunError && e.code === 'rate_limited') tampilkan('Pelan-pelan ya…');
}
```

## Widget dari npm (`mountWidget`)

```js
import { mountWidget } from '@lamun.my.id/crm-js/widget';

const widget = mountWidget({
  appKey: 'pk_live_…',
  locale: 'id',                 // atau 'en'
  onUnreadChange: (n) => setBadge(n),
});
await widget.identify({ id, userHash });
widget.open();
widget.shutdown({ logout: true });
```

Widget berada di dalam Shadow DOM tertutup: CSS situs tidak memengaruhi widget dan sebaliknya.
Warna, posisi (`right`/`left`), `team_name`, `greeting`, `input_placeholder`, dan `ask_email`
diambil dari pengaturan app di Lamun CRM. Di layar < 480 px panel tampil layar penuh. Esc
menutup panel dan fokus kembali ke tombol peluncur; pesan baru diumumkan ke pembaca layar
(`role="log"`), dan animasi dimatikan saat `prefers-reduced-motion` aktif. Isi pesan selalu
dirender sebagai teks; hanya URL `http(s)` yang dijadikan tautan
(`target="_blank" rel="noopener noreferrer"`).

### React

```jsx
import { useEffect } from 'react';
import { mountWidget } from '@lamun.my.id/crm-js/widget';

export function LamunChat({ user }) {
  useEffect(() => {
    const w = mountWidget({ appKey: import.meta.env.VITE_LAMUN_CRM_KEY });
    if (user) w.identify({ id: user.id, userHash: user.lamunHash }).catch(console.warn);
    return () => w.shutdown(); // tanpa logout: sesi tetap untuk halaman berikutnya
  }, [user?.id]);
  return null;
}
```

- Pasang sekali di komponen paling atas (layout), bukan di setiap halaman.
- Next.js / SSR: widget butuh `document`, jadi panggil hanya di `useEffect` atau muat komponen
  dengan `dynamic(() => import(...), { ssr: false })`. `@lamun.my.id/crm-js/server` hanya untuk route
  handler / server action.
- React StrictMode menjalankan effect dua kali saat development; `shutdown()` di cleanup
  membuatnya aman.
- Untuk UI sendiri, buat satu `createClient()` di modul terpisah (singleton) dan gunakan
  `subscribe` di dalam `useEffect`, kembalikan fungsi `stop` sebagai cleanup.

### Vue

```vue
<script setup>
import { onMounted, onBeforeUnmount } from 'vue';
import { mountWidget } from '@lamun.my.id/crm-js/widget';

let widget;
onMounted(() => { widget = mountWidget({ appKey: import.meta.env.VITE_LAMUN_CRM_KEY }); });
onBeforeUnmount(() => widget?.shutdown());
</script>
```

Nuxt: bungkus dengan `<ClientOnly>` atau taruh di plugin `*.client.ts`.

## Webhook

Lamun CRM mengirim `POST` ke URL Anda dengan header `Lamun-Event`, `Lamun-Delivery` (pakai
untuk dedupe) dan `Lamun-Signature: t=<unix>,v1=<hex>`. Tanda tangan dihitung atas **body mentah**,
jadi verifikasi sebelum JSON di-parse. Balas `2xx` dalam 10 detik; jika tidak, pengiriman diulang
(sampai 8 kali). Event: `contact.created`, `conversation.created`, `message.created`,
`conversation.closed`, `conversation.reopened`.

### Node.js / Express

```js
import express from 'express';
import { verifyWebhook } from '@lamun.my.id/crm-js/server';

app.post('/webhooks/lamun-crm', express.raw({ type: 'application/json' }), (req, res) => {
  const ok = verifyWebhook(req.body, req.get('Lamun-Signature'), process.env.LAMUN_CRM_WEBHOOK_SECRET);
  if (!ok) return res.sendStatus(400);
  const event = JSON.parse(req.body.toString('utf8')); // { type, app_id, created_at, data }
  // simpan req.get('Lamun-Delivery') untuk mengabaikan pengiriman ganda
  res.sendStatus(204);
});
```

`verifyWebhook(rawBody, header, secret, { toleranceSec = 300 })` membandingkan secara
constant-time dan menolak timestamp yang lebih tua/baru dari toleransi (`0` = tanpa cek waktu).

### PHP / Laravel

```php
Route::post('/webhooks/lamun-crm', function (Illuminate\Http\Request $request) {
    $raw = $request->getContent();
    $parts = [];
    foreach (explode(',', (string) $request->header('Lamun-Signature')) as $kv) {
        [$k, $v] = array_pad(explode('=', trim($kv), 2), 2, '');
        $parts[$k][] = $v;
    }
    $t = $parts['t'][0] ?? '';
    $expected = hash_hmac('sha256', $t . '.' . $raw, config('services.lamun_crm.webhook_secret'));
    $valid = ctype_digit($t) && abs(time() - (int) $t) <= 300
        && collect($parts['v1'] ?? [])->contains(fn ($s) => hash_equals($expected, $s));
    abort_unless($valid, 400);

    $event = json_decode($raw, true);
    // ...
    return response()->noContent();
})->withoutMiddleware([\Illuminate\Foundation\Http\Middleware\VerifyCsrfToken::class]);
```

## API server (`ServerClient`)

```js
import { ServerClient } from '@lamun.my.id/crm-js/server';

const crm = new ServerClient({ secretKey: process.env.LAMUN_CRM_SECRET_KEY });

await crm.upsertContact({ externalId: 'user-42', name: 'Sari', email: 'sari@contoh.id', attributes: { paket: 'pro' } });
const contact = await crm.getContact('user-42');
await crm.track('user-42', 'checkout', { total: 150000 });
const open = await crm.listConversations({ status: 'open' });
const { conversation } = await crm.startConversation({ externalId: 'user-42', body: 'Pesanan Anda sudah dikirim 📦', authorName: 'Bot Toko' });
await crm.reply(conversation.id, { body: 'Nomor resi: JNE123' });
const msgs = await crm.messages(conversation.id, { after: 0 });
await crm.setStatus(conversation.id, 'closed');
```

Input memakai camelCase (`externalId`, `authorName`, `clientId`); objek yang dikembalikan persis
seperti dari API (snake_case). `startConversation` dan `reply` otomatis mengirim `client_id`.
Batas: 1200 permintaan/menit per app.

## Content Security Policy

Jika situs memakai CSP, izinkan:

```
script-src https://crm.lamun.id;
connect-src https://crm.lamun.id;
style-src 'unsafe-inline';   /* widget memasang <style> di dalam Shadow DOM */
```

Tambahkan juga origin situs Anda ke `allowed_origins` app di Lamun CRM.

## Pengembangan

```bash
npm install
npm test            # vitest (happy-dom untuk widget)
npm run typecheck
npm run build       # dist/lib/* (ESM + CJS), dist/types/*, dist/widget.js (IIFE)
```

`dist/widget.js` adalah berkas yang disajikan di `https://crm.lamun.id/widget.js`.
