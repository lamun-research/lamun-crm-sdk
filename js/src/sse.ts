export interface SSEMessage {
  event: string;
  data: string;
  id?: string;
}

export interface SSEParser {
  /** Feed decoded text; chunks may split lines, fields or CRLF pairs anywhere. */
  push(chunk: string): void;
  /** Last `retry:` value in ms, if the server sent one. */
  retry(): number | undefined;
}

/**
 * Incremental parser for the text/event-stream format (WHATWG HTML §9.2):
 * comments (`: ping`), multi-line `data:`, `event:`, `id:`, `retry:`,
 * LF / CRLF / CR line endings. Calls `onMessage` per dispatched event.
 */
export function createSSEParser(onMessage: (m: SSEMessage) => void): SSEParser {
  let buf = '';
  let skipLF = false; // last chunk ended with CR; ignore a leading LF
  let event = '';
  let data: string[] = [];
  let hasData = false;
  let id: string | undefined;
  let retry: number | undefined;

  const line = (l: string) => {
    if (l === '') {
      if (hasData) onMessage({ event: event || 'message', data: data.join('\n'), id });
      event = '';
      data = [];
      hasData = false;
      return;
    }
    if (l[0] === ':') return;
    const i = l.indexOf(':');
    const field = i < 0 ? l : l.slice(0, i);
    let value = i < 0 ? '' : l.slice(i + 1);
    if (value[0] === ' ') value = value.slice(1);
    if (field === 'data') {
      data.push(value);
      hasData = true;
    } else if (field === 'event') event = value;
    else if (field === 'id') {
      if (value.indexOf('\0') < 0) id = value;
    } else if (field === 'retry') {
      if (/^\d+$/.test(value)) retry = +value;
    }
  };

  return {
    push(chunk) {
      if (skipLF && chunk[0] === '\n') chunk = chunk.slice(1);
      skipLF = false;
      buf += chunk;
      let start = 0;
      for (let i = 0; i < buf.length; i++) {
        const c = buf[i];
        if (c !== '\n' && c !== '\r') continue;
        line(buf.slice(start, i));
        if (c === '\r') {
          if (i + 1 === buf.length) skipLF = true;
          else if (buf[i + 1] === '\n') i++;
        }
        start = i + 1;
      }
      buf = buf.slice(start);
    },
    retry: () => retry,
  };
}
