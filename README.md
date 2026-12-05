# Lamun CRM SDKs

Client SDKs for Lamun CRM (messenger + customer data). The backend HTTP contract lives in
`lamun-crm-backend/docs/API.md`; every SDK here follows it.

| Folder | Package | Status |
|---|---|---|
| [`js/`](js/) | `@lamun.my.id/crm-js`: website widget (`widget.js`), headless client (web, Electron, Tauri, React Native, Capacitor), Node server helpers | Ready |
| [`flutter/`](flutter/) | `lamun_crm`: Flutter SDK for Android and iOS (validated handshake + hosted chat page) | Ready, not yet on pub.dev |
| `kotlin/`, `swift/` | Native Android / iOS SDKs | Planned |
| `php/` | Server helpers (`user_hash`, webhook verification, server API) | Planned |

Quick start for the JS package:

```bash
cd js
npm install
npm test
npm run build   # → js/dist/widget.js (served as https://crm.lamun.id/widget.js), js/dist/lib/*
```

Usage docs (Bahasa Indonesia): [`js/README.md`](js/README.md).
