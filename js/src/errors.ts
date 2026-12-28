/**
 * Error thrown for every failed API call. `status` is the HTTP status
 * (0 for network failures) and `code` the API error code, e.g.
 * `session_expired`, `identity_invalid`, `rate_limited`, `invalid`.
 */
export class LamunError extends Error {
  readonly status: number;
  readonly code: string;
  /**
   * The whole error body, e.g. `{ kind, limit }` of an attachment upload refused with
   * `413 too_large`.
   */
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message?: string, details?: Record<string, unknown>) {
    super(message || code);
    this.name = 'LamunError';
    this.status = status;
    this.code = code;
    if (details) this.details = details;
  }

  /** Worth retrying with the same client_id (network, 5xx, 429). */
  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

/** Builds a LamunError from a non-2xx response (`{error, message}` body). */
export async function errorFromResponse(res: Response): Promise<LamunError> {
  let text = '';
  try {
    text = await res.text();
  } catch {
    /* body unreadable */
  }
  return errorFromBody(res.status, text);
}

/** Builds a LamunError from a status and a raw (JSON or not) error body. */
export function errorFromBody(status: number, text: string): LamunError {
  let code = 'http_' + status;
  let message = '';
  let details: Record<string, unknown> | undefined;
  try {
    const j = JSON.parse(text);
    if (j && typeof j === 'object') {
      details = j;
      if (typeof j.error === 'string') code = j.error;
      if (typeof j.message === 'string') message = j.message;
    }
  } catch {
    /* non-JSON body */
  }
  return new LamunError(status, code, message || code, details);
}
