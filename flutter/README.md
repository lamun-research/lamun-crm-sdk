# lamun_crm

SDK Flutter untuk **Lamun CRM** ([crm.lamun.id](https://crm.lamun.id)): chat dengan tim kamu,
identifikasi user, pencatatan event, dan jumlah pesan belum dibaca, langsung dari aplikasi
Android dan iOS.

SDK ini sengaja tipis. Tampilan chat adalah halaman yang di-host Lamun CRM
(`https://crm.lamun.id/chat.html`) dan dibuka di web view layar penuh, sehingga perubahan tampilan
di Lamun CRM (warna, logo, salam, jam kerja) langsung berlaku tanpa rilis ulang aplikasi.

| Platform | Status |
|---|---|
| Android (minSdk 24) | Didukung |
| iOS 13+ | Didukung |
| Web / desktop | Tidak didukung. Untuk web pakai `widget.js` / SDK JavaScript |

## Instalasi

```yaml
dependencies:
  lamun_crm: ^0.1.0
```

```sh
flutter pub get
```

Dependensi: `http`, `shared_preferences`, `package_info_plus`, `webview_flutter`, `url_launcher`.

## 1. Daftarkan aplikasi di Lamun CRM

Buka **Lamun CRM → Integrasi → Mobile**, buat aplikasi Mobile, lalu salin **publishable key**
(`pk_live_…`). Kunci ini boleh ada di aplikasi. **Secret key (`sk_live_…`) jangan pernah ditaruh di
aplikasi**; secret key hanya untuk server kamu.

Aplikasi Mobile hanya menerima koneksi dari aplikasi yang terdaftar:

| Platform | Yang didaftarkan |
|---|---|
| Android | *Package name* (`applicationId`) + fingerprint **SHA-256** sertifikat penanda tangan (SHA-1 juga diterima) |
| iOS | *Bundle ID*, opsional *Team ID* |

Sebelum didaftarkan, setiap panggilan akan ditolak dengan `403` (lihat [Error](#error)).

### Android: mencari SHA-256

Setiap kunci penanda tangan punya fingerprint sendiri. Daftarkan semua yang dipakai:

- **Debug** (saat `flutter run`) dan kunci **upload / release** kamu:

  ```sh
  cd android
  ./gradlew signingReport
  ```

  Ambil baris `SHA-256` dari varian `debug` dan `release`. Alternatif dengan `keytool`:

  ```sh
  keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android -keypass android
  ```

- **Play App Signing**: jika aplikasi didistribusikan lewat Google Play dengan Play App Signing,
  aplikasi di perangkat pengguna ditandatangani oleh kunci Google. Salin SHA-256 dari
  **Play Console → Uji dan rilis → Integritas aplikasi → Penandatanganan aplikasi**
  (*App signing key certificate*).

Fingerprint boleh ditempel dengan atau tanpa `:`.

SDK membaca fingerprint sertifikat aplikasi yang sedang berjalan lewat `package_info_plus`
(`buildSignature`, SHA-256) dan mengirimnya di header `X-Lamun-App-Cert`. Tidak ada kode native
tambahan yang perlu kamu tulis.

### iOS: Bundle ID dan Team ID

Daftarkan *Bundle ID* aplikasi (Xcode → Runner → Signing & Capabilities). *Team ID* boleh
dikosongkan. Kalau kamu mengisinya di Lamun CRM, aplikasi **wajib** mengirim Team ID yang sama,
dan karena iOS tidak memberi tahu aplikasi Team ID-nya saat berjalan, berikan lewat `init`:

```dart
LamunCRM.init(appKey: 'pk_live_…', iosTeamId: 'ABCDE12345');
```

Team ID ada di [developer.apple.com → Membership](https://developer.apple.com/account).

## 2. Siapkan proyek

**Android** (`android/app/build.gradle(.kts)`): `minSdk = 24` atau lebih tinggi. Pastikan
`android/app/src/main/AndroidManifest.xml` punya izin internet (dibutuhkan build release):

```xml
<uses-permission android:name="android.permission.INTERNET"/>
```

**iOS**: deployment target 13.0 atau lebih tinggi (`ios/Podfile`: `platform :ios, '13.0'`).
Tidak ada izin tambahan.

## 3. Pakai

```dart
import 'package:lamun_crm/lamun_crm.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  LamunCRM.init(appKey: 'pk_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'); // locale: 'id' (bawaan) atau 'en'
  runApp(const MyApp());
}
```

Buka chat (layar penuh; tombol tutup di halaman chat menutupnya kembali):

```dart
ElevatedButton(
  onPressed: () => LamunCRM.open(context),
  child: const Text('Chat dengan kami'),
);
```

### Identifikasi user (`user_hash`)

Tanpa `identify`, pengguna dianggap pengunjung anonim. Riwayatnya disimpan per instalasi lewat
`anon_id` yang dibuat sekali dan disimpan dengan `shared_preferences`.

Untuk mengaitkan chat dengan akun di sistem kamu, **server kamu** menghitung:

```
user_hash = hex(HMAC-SHA256(kunci = secret key, pesan = id user))
```

lalu mengirimkannya ke aplikasi (misalnya di respons login atau endpoint `/me`). Jangan pernah
menghitung `user_hash` di aplikasi, karena itu berarti secret key ikut terbawa di aplikasi.

Contoh di server:

```js
// Node.js
import { createHmac } from 'node:crypto';
const userHash = createHmac('sha256', process.env.LAMUN_CRM_SECRET_KEY).update(String(user.id)).digest('hex');
```

```php
// PHP
$userHash = hash_hmac('sha256', (string) $user->id, getenv('LAMUN_CRM_SECRET_KEY'));
```

Di aplikasi, setelah login **dan setiap kali aplikasi dibuka selama user masih login**:

```dart
final me = await api.getMe(); // dari server kamu: id, userHash, nama, email
await LamunCRM.identify(
  id: me.id,
  userHash: me.lamunUserHash,
  name: me.name,
  email: me.email,
  phone: me.phone,                      // opsional
  attributes: {'paket': 'pro'},         // opsional
);
```

Riwayat chat anonim di perangkat itu digabung ke kontak terverifikasi. `identify` dengan data
yang sama tidak membuat sesi baru. Jika `id` dan `user_hash` tidak cocok, muncul
`LamunCRMException` dengan kode `identity_invalid`.

Saat user logout dari aplikasi kamu:

```dart
await LamunCRM.logout(); // hapus token, buat anon_id baru
```

### Event

```dart
await LamunCRM.track('lihat_produk', {'sku': 'KAOS-01', 'harga': 99000});
```

Nama event `[A-Za-z0-9_.:-]{1,64}`, properti maksimal 30 kunci / 4 KiB. Event tidak dikirim ulang
otomatis (tidak punya kunci idempoten).

### Pesan belum dibaca

```dart
final n = await LamunCRM.unreadCount(); // jumlah contact_unread semua percakapan

ValueListenableBuilder<int>(
  valueListenable: LamunCRM.unread,     // juga diperbarui live dari halaman chat
  builder: (context, unread, _) => Badge(
    isLabelVisible: unread > 0,
    label: Text('$unread'),
    child: const Icon(Icons.chat),
  ),
);

LamunCRM.unreadStream.listen((n) => print('belum dibaca: $n'));
```

## Sesi

- `POST /v1/widget/session` dipanggil sekali; token (`vt_…`, berlaku 30 hari) disimpan dan dipakai
  ulang setelah aplikasi dibuka kembali.
- Token kedaluwarsa (`401 session_expired`) diganti otomatis dengan sesi baru untuk `anon_id` yang
  sama, lalu permintaan diulang sekali. Di halaman chat, SDK membuat sesi baru dan meneruskan
  token ke halaman (`window.LamunCRM('setToken', …)`).
- Pembuatan sesi dan pembacaan data diulang otomatis (maksimal 2 kali, jeda 0,4 s / 0,8 s) saat
  jaringan gagal, `429`, atau `5xx`. `anon_id` dan identitas yang dikirim tetap sama.
- Setiap permintaan ke `/v1/widget/*` membawa header aplikasi native:

  | Header | Android | iOS |
  |---|---|---|
  | `X-Lamun-Platform` | `android` | `ios` |
  | `X-Lamun-App-Id` | package name | bundle ID |
  | `X-Lamun-App-Cert` | SHA-256 sertifikat (`AB:CD:…`) | – |
  | `X-Lamun-Team-Id` | – | `iosTeamId` dari `init`, jika diisi |

## Halaman chat

`LamunCRM.open(context)` membuka `https://crm.lamun.id/chat.html` di `webview_flutter`. Halaman
berkomunikasi dengan aplikasi lewat `JavaScriptChannel` bernama `LamunCRMBridge`
(`ready`, `session_expired`, `unread`, `close`). Web view hanya memuat halaman dari origin Lamun
CRM; tautan lain (situs, `mailto:`, `tel:`) dibuka di browser / aplikasi sistem lewat
`url_launcher`, skema lain diblokir.

Ingin menaruh chat di rute sendiri (misalnya tab)? Pakai widget-nya langsung:

```dart
LamunChatPage(client: LamunCRM.instance, onClose: () => tabController.animateTo(0));
```

## Error

Semua kegagalan berupa `LamunCRMException`:

| Properti | Isi |
|---|---|
| `code` | Kode API (`identity_invalid`, `rate_limited`, `cert_not_allowed`, …) atau lokal (`network_error`, `invalid`, `not_initialized`) |
| `message` | Penjelasan |
| `status` | Status HTTP, `0` jika tidak ada respons |
| `retryable` | `true` untuk gangguan jaringan, `429`, `5xx` |
| `isValidationError` | `true` jika aplikasi belum terdaftar (lihat di bawah) |

Penolakan validasi aplikasi (`403`):

| Kode | Arti | Perbaikan |
|---|---|---|
| `platform_mismatch` | Kunci bukan milik aplikasi Mobile, atau dipanggil dari browser (Flutter web) | Pakai publishable key dari aplikasi Mobile |
| `app_not_allowed` | Package name / bundle ID belum terdaftar | Tambahkan di Integrasi → Mobile |
| `cert_not_allowed` | SHA-256 sertifikat belum terdaftar untuk package itu | Tambahkan SHA-256 debug, release, dan Play App Signing |
| `team_not_allowed` | Team ID tidak cocok / tidak dikirim | Isi `iosTeamId` di `init` atau kosongkan Team ID di CRM |

Pesan error menyebut nilai persis yang dikirim aplikasi (package, fingerprint, bundle ID) sehingga
bisa langsung disalin ke **Lamun CRM → Integrasi → Mobile**. Penolakan terakhir juga terlihat di
halaman aplikasi tersebut di Lamun CRM.

```dart
try {
  await LamunCRM.identify(id: me.id, userHash: me.lamunUserHash);
} on LamunCRMException catch (e) {
  if (e.isValidationError) debugPrint(e.message); // daftarkan aplikasi di Lamun CRM
}
```

## Pengujian

`LamunCRMClient` bisa dibuat langsung dengan `http.Client`, penyimpanan, dan identitas aplikasi
tiruan:

```dart
final client = LamunCRMClient(
  appKey: 'pk_live_…',
  httpClient: MockClient(handler),                         // package:http/testing.dart
  storage: MemoryLamunStorage(),
  platformInfo: const StaticLamunPlatformInfo(
    LamunAppIdentity(platform: 'android', appId: 'com.toko.app', cert: 'AB:CD:…'),
  ),
);
LamunCRM.useClient(client);
```

## Keterbatasan

- Validasi aplikasi mencegah penyalahgunaan iseng publishable key, bukan bukti identitas: header bisa
  ditiru. Perlindungan data user tetap `identity_required` + `user_hash`. Atestasi perangkat
  (Play Integrity / App Attest) direncanakan untuk tahap berikutnya.
- Jika kunci penanda tangan Android dirotasi (APK Signature Scheme v3), yang dikirim adalah
  sertifikat pertama dalam riwayat rotasi; daftarkan sertifikat lama dan baru.
- Notifikasi push belum tersedia; pakai `unreadCount()` saat aplikasi kembali aktif.

## Contoh

Lihat [`example/`](example/).

## Lisensi

MIT
