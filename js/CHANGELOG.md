# Changelog

All notable changes to this project will be documented in this file.

## [0.1.0]

- Initial release of the `@lamun.my.id/crm-js` package for Lamun CRM (https://crm.lamun.id).
- Headless client: widget sessions, identity verification with `user_hash`, idempotent `send` and
  `startConversation` with automatic retries, and a realtime stream with reconnect and resync.
- `@lamun.my.id/crm-js/widget`: embeddable chat widget in a Shadow DOM (`mountWidget`), Indonesian and English copy.
- `@lamun.my.id/crm-js/server`: `userHash`, `verifyWebhook`, and `ServerClient` for the secret-key API.
- `widget.js` IIFE build, also served at https://crm.lamun.id/widget.js.
