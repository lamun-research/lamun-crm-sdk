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
}

/** App `settings` (all optional) as configured in the CRM app. */
export interface AppSettings {
  color?: string;
  position?: 'right' | 'left';
  team_name?: string;
  greeting?: string;
  away_message?: string;
  input_placeholder?: string;
  ask_email?: boolean;
  [key: string]: unknown;
}

export interface PublicApp {
  name: string;
  settings: AppSettings;
  identity_required: boolean;
}

/** Widget-visible contact (`{id, name, email, verified}`). */
export interface WidgetContact {
  id: string;
  name: string;
  email: string;
  verified: boolean;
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
