// The page's long streams over one WebSocket (routes/page-channel.mjs, break-it H3).
// Each stream looks like an EventSource (addEventListener, readyState, close) and
// is fed the same "event: … / data: …" lines the server's route writes; a page
// sending its ordinary requests is never kept waiting by them. Like EventSource,
// it tries again by itself when Golaam goes away, and says so ('error'), then
// 'open' once each stream is back.

const RETRY_MS = 2_000;

/** Server-Sent Events text, which may arrive in pieces: each whole event, as { type, data }. */
export function createEventReader() {
  let rest = '';
  return text => {
    rest += text.replace(/\r\n?/g, '\n');
    const events = [];
    let cut;
    while ((cut = rest.indexOf('\n\n')) !== -1) {
      const block = rest.slice(0, cut);
      rest = rest.slice(cut + 2);
      let type = 'message';
      const data = [];
      for (const line of block.split('\n')) {
        if (!line || line.startsWith(':')) continue;
        const colon = line.indexOf(':');
        const field = colon === -1 ? line : line.slice(0, colon);
        const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'event') type = value;
        else if (field === 'data') data.push(value);
      }
      if (data.length) events.push({ type, data: data.join('\n') });
    }
    return events;
  };
}

/**
 * `address`: the channel's ws:// address, token included.
 * @returns {{ stream(path: string): EventSource-like }}
 */
export function createPageChannel(address, { Socket = WebSocket, setTimer = setTimeout, retryMs = RETRY_MS } = {}) {
  const streams = new Map();
  let socket = null;
  let retry = null;
  let nextId = 1;

  const say = message => { if (socket?.readyState === 1) socket.send(JSON.stringify(message)); };

  function connect() {
    retry = null;
    const me = new Socket(address);
    socket = me;
    me.addEventListener('open', () => { for (const [id, s] of streams) say({ open: id, path: s.path }); });
    me.addEventListener('message', e => {
      let message;
      try { message = JSON.parse(e.data); } catch { return; }
      streams.get(message.id)?.hear(message);
    });
    me.addEventListener('close', () => {
      if (socket !== me) return;
      socket = null;
      for (const s of streams.values()) s.dropped();
      if (streams.size && !retry) retry = setTimer(connect, retryMs);
    });
  }

  function stream(path) {
    const id = nextId++;
    const listeners = new Map();
    const read = createEventReader();
    const fire = (type, event) => { for (const fn of listeners.get(type) ?? []) { try { fn(event); } catch { /* one listener's trouble stays its own */ } } };
    const source = {
      readyState: 0,
      addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      close() {
        if (source.readyState === 2) return;
        source.readyState = 2;
        streams.delete(id);
        say({ close: id });
      },
    };
    streams.set(id, {
      path,
      hear(message) {
        if (message.open) { source.readyState = 1; fire('open', { type: 'open' }); }
        else if (message.failed) { source.readyState = 2; streams.delete(id); fire('error', { type: 'error' }); }
        else if (message.end) {
          // The route ended it: asked again a moment later, as EventSource does.
          source.readyState = 0;
          fire('error', { type: 'error' });
          setTimer(() => { if (streams.has(id)) say({ open: id, path }); }, retryMs);
        }
        else if (typeof message.text === 'string') for (const event of read(message.text)) fire(event.type, event);
      },
      dropped() {
        if (source.readyState === 2) return;
        source.readyState = 0;
        fire('error', { type: 'error' });
      },
    });
    if (socket?.readyState === 1) say({ open: id, path });
    else if (!socket && !retry) connect();
    return source;
  }

  return { stream };
}

const channels = new Map();
/** This page's one channel (one per token), and a stream on it. */
export function pageStream(path, token, where = location) {
  let channel = channels.get(token);
  if (!channel) {
    const address = new URL('/api/page-channel', where.href);
    address.protocol = where.protocol === 'https:' ? 'wss:' : 'ws:';
    address.searchParams.set('token', token);
    channel = createPageChannel(address.href);
    channels.set(token, channel);
  }
  return channel.stream(path);
}
