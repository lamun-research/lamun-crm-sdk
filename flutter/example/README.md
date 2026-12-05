# lamun_crm_example

Contoh aplikasi untuk paket `lamun_crm`.

```sh
flutter run --dart-define=LAMUN_APP_KEY=pk_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Daftarkan dulu package name `id.lamun.lamun_crm_example` beserta SHA-256 sertifikat debug kamu
(`cd android && ./gradlew signingReport`) di Lamun CRM → Integrasi → Mobile. Untuk iOS, daftarkan
bundle ID `id.lamun.lamunCrmExample` (atau bundle ID kamu sendiri).
