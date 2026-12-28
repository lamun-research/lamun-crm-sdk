/** Objects as returned by the Lamun CRM API (snake_case, exactly as on the wire). */

export type AuthorType = 'contact' | 'agent' | 'bot' | 'system';

export interface Contact {
  id: string;
  app_id?: string;
  workspace_id?: string;
  external_id?: string | null;
  name: string;
  email: string;
  phone?: string;
  verified: boolean;
  attributes?: Record<string, unknown>;
  last_seen_at?: string;
  created_at?: string;
}

export interface Conversation {
  id: string;
  app_id: string;
  contact_id: string;
  status: 'open' | 'closed';
  assignee_id: string | null;
  preview: string;
  last_author: AuthorType;
  last_message_at: string;
  agent_unread: number;
  contact_unread: number;
  created_at: string;
  contact?: Contact;
}

export interface Message {
  id: string;
  conversation_id: string;
  seq: number;
  author_type: AuthorType;
  author_id?: string;
  author_name: string;
  body: string;
  client_id?: string | null;
  created_at: string;
  /** Quick replies of an auto-respond bot message; each sends `value` (the same choices are numbered in `body`). */
  options?: QuickReply[];
  /** Bot step this message belongs to. */
  bot_node?: string;
  /** Files attached to the message (servers since 2026-12-28). `body` may be `''` when present. */
  attachments?: Attachment[];
}

/** A file attached to a message. */
export interface Attachment {
  /** `att_<24 hex>` */
  id: string;
  /** Sanitized file name; its extension matches the type. */
  name: string;
  /** Sniffed by the server from the bytes, e.g. `image/png`, `application/pdf`. */
  content_type: string;
  kind: 'image' | 'video' | 'file';
  /** Bytes. */
  size: number;
  /** Images only. */
  width?: number;
  height?: number;
  /** Signed download URL (widget: valid 1 to 2 hours; fetch the messages again for a fresh one). */
  url: string;
  /** Smaller preview of an image, when the server made one. */
  thumb_url?: string;
}

/** Attachment limits of an app (`app.attachments`); `null` when the CRM cannot store files. */
export interface AttachmentLimits {
  /** Attachments per message. */
  max_files: number;
  image_bytes: number;
  video_bytes: number;
  file_bytes: number;
  /** `<input accept>` list: MIME types and `.ext` entries. */
  accept: string;
}

export interface QuickReply {
  value: string;
  label: string;
}

/** App `settings` (all optional) as configured in the CRM app. */
export interface AppSettings {
  /** Main colour `#rrggbb` (header, launcher, send button). */
  color?: string;
  /** Bubbles from the team/bot, `#rrggbb`. */
  agent_bubble_color?: string;
  /** Bubbles from the visitor, `#rrggbb`. */
  customer_bubble_color?: string;
  position?: 'right' | 'left';
  /** Header title. */
  team_name?: string;
  /** Text next to the round launcher; "" = icon only. */
  launcher_label?: string;
  greeting?: string;
  /** Header status line while online / offline. */
  online_text?: string;
  offline_text?: string;
  /** Shown at the end of the thread while offline. */
  away_message?: string;
  availability?: 'auto' | 'online' | 'offline';
  office_hours?: { timezone: string; days: Record<string, [string, string][]> };
  input_placeholder?: string;
  /**
   * Contact card: after an anonymous visitor's first message, ask for name and email (optional)
   * with "send me a copy of this conversation" inside the conversation. Asked once per visitor.
   */
  ask_email?: boolean;
  /** Email the visitor a transcript when the conversation is resolved (pre-ticks the copy box). */
  transcript_email?: boolean;
  /** Pre-chat form for anonymous visitors: which details to ask before the first message. */
  prechat?: { name?: PrechatField; email?: PrechatField; phone?: PrechatField };
  [key: string]: unknown;
}

export interface PublicApp {
  name: string;
  platform?: 'web' | 'mobile' | 'desktop';
  settings: AppSettings;
  identity_required: boolean;
  /** Computed by the server at request time. Absent on older servers (treat as online). */
  online?: boolean;
  /** App logo (https), or null. */
  logo_url?: string | null;
  /** Attachment limits; `null` or absent = attachments are not available (hide the attach UI). */
  attachments?: AttachmentLimits | null;
}

/** `optional` or `required`; a missing field is not asked. */
export type PrechatField = 'optional' | 'required';

/** Widget-visible contact (`{id, name, email, phone, verified}`). */
export interface WidgetContact {
  /**
   * `''` for an anonymous visitor who has not engaged yet: servers since 2026-12-26 create the
   * contact with the first message (or details), not when the widget loads.
   */
  id: string;
  name: string;
  email: string;
  /** Sent by servers since 2026-12-17. */
  phone?: string;
  verified: boolean;
  /** Contact card answer (servers since 2026-12-27): `''` not answered yet, `skipped` or `submitted`. */
  details_prompt?: '' | 'skipped' | 'submitted';
  /** The visitor asked for transcripts at their current email (servers since 2026-12-27). */
  transcript_opt_in?: boolean;
}

/** Answer to the contact card (`POST /v1/widget/contact/card`). */
export interface ContactCardAnswer {
  action: 'submit' | 'skip';
  name?: string;
  email?: string;
  /** "Send me a copy of this conversation by email" was ticked. */
  transcript?: boolean;
}

export interface SessionInfo {
  contact: WidgetContact;
  app: PublicApp;
}

export type StreamEventType =
  | 'ready'
  | 'conversation.created'
  | 'message.created'
  | 'conversation.updated'
  | 'conversation.read'
  | 'resync'
  | (string & {});

/** Payload of realtime events: ids only, fetch what changed. */
export interface StreamSignal {
  type?: string;
  workspace_id?: string;
  app_id?: string;
  conversation_id?: string;
  contact_id?: string;
  message_id?: string;
}

export interface StreamEvent {
  type: StreamEventType;
  data: StreamSignal;
  /** True on a `ready` that follows a dropped connection: refetch visible data. */
  reconnected?: boolean;
}
