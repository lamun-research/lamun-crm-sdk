# Changelog

All notable changes to this project will be documented in this file.

## [0.5.0]

- Attachments (servers since 2026-12-28). The widget has a paperclip button, pastes screenshots
  from the clipboard and accepts files dropped on the panel. Each file shows a chip with upload
  progress, a remove button and a localized error (en / id / pt, from the page language); the
  message is sent once its uploads finish, and may have no text. Messages show image thumbnails
  with a lightbox, inline video players and file cards. Files are checked against
  `app.attachments` (5 per message; images 10 MB, videos 50 MB, other files 20 MB, allowlisted
  types) before uploading; the server checks the real bytes again. An image whose signed URL
  expired reloads the conversation's messages once.
- `client.uploadAttachment(file, name?, { onProgress, signal })` (XMLHttpRequest progress in
  browsers), `SendOptions.attachmentIds` for `send` / `startConversation`, types `Attachment`,
  `AttachmentLimits`, `Message.attachments`, `PublicApp.attachments`, `UploadOptions`.
- `LamunError.details`: the whole error body (e.g. `kind` and `limit` of `too_large`).
- `chat.html` CSP allows `media-src https:` for video attachments.

## [0.4.1]

- One open conversation per visitor: opening the widget goes straight to the visitor's open
  conversation, and on the list the main button reads "Continue the conversation" while one is
  open. A new conversation starts only after the team resolved the previous ones. Servers since
  2026-12-27 apply the same rule to `startConversation` (it returns `continued: true` and the
  existing conversation); the widget then loads that conversation's whole history.

## [0.4.0]

- Contact card: with the app setting `ask_email`, anonymous visitors get an inline card after their
  first message (below the bot reply and its quick replies) asking for name and email, both
  optional, plus "Send me a copy of this conversation by email" when the app has
  `transcript_email` on (ticked by default). "Send" / "Skip" (one tap); the answer is stored on the
  server (`contact.details_prompt`) so the card is shown once per visitor. Copy in English,
  Indonesian or Portuguese from the page language, else the widget language. Replaces the
  email-only bar of earlier versions.
- `client.answerContactCard({ action, name?, email?, transcript? })` and `client.visitorLocale()`.
- `WidgetContact.details_prompt` / `transcript_opt_in`, `AppSettings.transcript_email`.
- README: webhook section restored (the 0.3.0 file was damaged by a bad edit).

## [0.3.0]

- Auto-respond bot: bot messages carry `options` (quick replies, `{ value, label }`) and
  `bot_node`. The widget shows the options of the newest bot menu as buttons; tapping one sends
  its `value` (the same number is in the message text, so older widgets still work).
- Messages are sent with `X-Lamun-Locale` (new client option `locale`, default the page's
  `<html lang>`, else `navigator.language`) so the bot answers in the visitor's language.
- Webhook docs: `X-Lamun-*` headers, event envelope and the new events.

## [0.2.1]

- Works with servers that create a visitor's contact only when the visitor engages (Lamun CRM since
  2026-12-26): before that `contact.id` is `''`. The widget and client adopt the contact created by
  the first message (`conversation.contact_id`), `setContact()` lifts the pre-chat form when it is
  the call that creates the contact, and a new anonymous session always resets the panel.

## [0.2.0]

- Pre-chat form: app setting `prechat` (`name` / `email` / `phone`, each `optional` or
  `required`) asks anonymous visitors for their details before the first message. Verified
  (`identify`) users are never asked; required fields must be filled before the composer appears.
- `setContact({ name, email, phone })` on the widget handle and `window.LamunCRM('setContact', …)`
  for anonymous visitors whose details the host page already knows.
- `WidgetContact.phone` (sent by the server since 2026-12-17).

- Widget appearance from app `settings`: `agent_bubble_color`, `customer_bubble_color`, `team_name`
  as the header title, `launcher_label` (text pill next to the launcher, hidden when it does not
  fit), app logo (`logo_url`, https only) in the header and launcher, text colours chosen by contrast.
- Online/offline status line (`online_text` / `offline_text`) and `away_message` bubble while
  offline. The app is re-read when the panel opens and every 5 minutes while it is open.
- `createClient({ platform })` for mobile/desktop apps: sends `X-Lamun-Platform`, `X-Lamun-App-Id`,
  `X-Lamun-App-Cert` (Android) and `X-Lamun-Team-Id` (iOS) on every `/v1/widget/*` request.
- Seeded visitor tokens: `createClient({ token, onSessionExpired })` never creates sessions itself;
  `client.setToken()` resumes. `window.LamunCRM('setToken', …)` in widget.js.
- `mountWidget({ mode: 'page', onClose, onReady })`: full-page, always-open chat without a launcher.
- `dist/chat.html` (`@lamun.my.id/crm-js/chat.html`): hosted chat page for native SDK web views
  (fragment token, `LamunCRMBridge` messages `ready`, `session_expired`, `unread`, `close`).
- The header status line replaces the greeting under the title; the greeting stays the first bubble.

## [0.1.0]

- Initial release of the `@lamun.my.id/crm-js` package for Lamun CRM (https://crm.lamun.id).
- Headless client: widget sessions, identity verification with `user_hash`, idempotent `send` and
  `startConversation` with automatic retries, and a realtime stream with reconnect and resync.
- `@lamun.my.id/crm-js/widget`: embeddable chat widget in a Shadow DOM (`mountWidget`), Indonesian and English copy.
- `@lamun.my.id/crm-js/server`: `userHash`, `verifyWebhook`, and `ServerClient` for the secret-key API.
- `widget.js` IIFE build, also served at https://crm.lamun.id/widget.js.
