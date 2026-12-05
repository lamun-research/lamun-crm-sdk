# Changelog

## 0.1.0

- Initial release of the `lamun_crm` Flutter package for Lamun CRM (https://crm.lamun.id).
- `LamunCRM.init`, `identify` (with server-computed `user_hash`), `logout`, `track`, `unreadCount`,
  `unread` notifier and `unreadStream`.
- Visitor sessions: `anon_id` persisted with `shared_preferences`, token reuse across launches,
  automatic renewal on `401 session_expired`, retries on network errors, 429 and 5xx.
- Native app headers on every widget request: `X-Lamun-Platform`, `X-Lamun-App-Id`,
  `X-Lamun-App-Cert` (Android signing certificate SHA-256) and optional `X-Lamun-Team-Id` (iOS).
- `LamunCRM.open(context)`: hosted chat page in a full-screen web view with the `LamunCRMBridge`
  channel (`ready`, `session_expired`, `unread`, `close`); external links open in the system browser.
- `LamunCRMException` with registration help for app-validation rejections
  (`platform_mismatch`, `app_not_allowed`, `cert_not_allowed`, `team_not_allowed`).
