import { describe, expect, it } from 'vitest';
import { createSSEParser, type SSEMessage } from '../src/sse';

function parse(chunks: string[]) {
  const out: SSEMessage[] = [];
  const p = createSSEParser((m) => out.push(m));
  for (const c of chunks) p.push(c);
  return { out, p };
}

const STREAM =
  'retry: 3000\nevent: ready\ndata: {}\n\n' +
  ': ping\n\n' +
  'event: message.created\ndata: {"type":"message.created","conversation_id":"cv_1"}\n\n' +
  'data: line one\ndata: line two\ndata:\n\n' +
  'event: reconnect\ndata: {}\n\n';

describe('SSE parser', () => {
  it('parses events, comments, retry and multi-line data', () => {
    const { out, p } = parse([STREAM]);
    expect(out).toEqual([
      { event: 'ready', data: '{}', id: undefined },
      { event: 'message.created', data: '{"type":"message.created","conversation_id":"cv_1"}', id: undefined },
      { event: 'message', data: 'line one\nline two\n', id: undefined },
      { event: 'reconnect', data: '{}', id: undefined },
    ]);
    expect(p.retry()).toBe(3000);
  });

  it('gives the same result for every chunk split, including one char at a time', () => {
    const whole = parse([STREAM]).out;
    expect(parse(STREAM.split('')).out).toEqual(whole);
    for (let i = 1; i < STREAM.length; i++) {
      expect(parse([STREAM.slice(0, i), STREAM.slice(i)]).out).toEqual(whole);
    }
  });

  it('handles CRLF and CR line endings, also when CR and LF land in different chunks', () => {
    const crlf = STREAM.replace(/\n/g, '\r\n');
    const cr = STREAM.replace(/\n/g, '\r');
    const whole = parse([STREAM]).out;
    expect(parse([crlf]).out).toEqual(whole);
    expect(parse([cr]).out).toEqual(whole);
    expect(parse(crlf.split('')).out).toEqual(whole);
    expect(parse(['event: a\r', '\ndata: 1\r', '\n\r', '\n']).out).toEqual([{ event: 'a', data: '1', id: undefined }]);
  });

  it('ignores comment-only blocks, events without data and unknown fields; keeps one leading space rule', () => {
    const { out } = parse([': hello\n\nevent: nothing\n\nfoo: bar\ndata:  two spaces\nid: 7\n\ndata\n\n']);
    expect(out).toEqual([
      { event: 'message', data: ' two spaces', id: '7' },
      { event: 'message', data: '', id: '7' },
    ]);
  });

  it('does not dispatch an unterminated event', () => {
    expect(parse(['event: x\ndata: 1\n']).out).toEqual([]);
  });
});
