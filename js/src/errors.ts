/**
 * Error thrown for every failed API call. `status` is the HTTP status
 * (0 for network failures) and `code` the API error code, e.g.
 * `session_expired`, `identity_invalid`, `rate_limited`, `invalid`.
 */
export class LamunError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message?: string) {
    super(message || code);
    this.name = 'LamunError';
    this.status = status;
    this.code = code;
  }

  /** Worth retrying with the same client_id (network, 5xx, 429). */
  get retryable(): boolean {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

/** Builds a LamunError from a non-2xx response (`{error, message}` body). */
export async function errorFromResponse(res: Response): Promise<LamunError> {
  let code = 'http_' + res.status;
  let message = '';
  try {
    const j = await res.json();
    if (j && typeof j.error === 'string') code = j.error;
    if (j && typeof j.message === 'string') message = j.message;
  } catch {
    /* non-JSON body */
  }
  return new LamunError(res.status, code, message || code);
}
