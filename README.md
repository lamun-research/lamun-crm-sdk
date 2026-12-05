# Lamun CRM SDKs

Client SDKs for Lamun CRM (messenger + customer data). The backend HTTP contract lives in
`lamun-crm-backend/docs/API.md`; every SDK here follows it.

| Folder | Package | Status |
|---|---|---|
| [`js/`](js/) | `@lamun.my.id/crm-js`: headless browser client, embeddable chat widget (`widget.js`), Node server helpers | Ready |
| `dart/` | Flutter / Dart client | Planned |
| `kotlin/` | Android client | Planned |
| `php/` | Server helpers (`user_hash`, webhook verification, server API) | Planned |

Quick start for the JS package:

```bash
cd js
npm install
npm test
npm run build   # → js/dist/widget.js (served as https://crm.lamun.id/widget.js), js/dist/lib/*
```

Usage docs (Bahasa Indonesia): [`js/README.md`](js/README.md).
