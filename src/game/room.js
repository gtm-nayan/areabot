// Online games over Nostr. Both browsers publish encrypted messages to a few
// public relays and read each other's there: no account, no server of ours,
// and it works on any network that can open a WebSocket to the relays. (A
// direct browser-to-browser WebRTC link, tried first, failed on some networks
// and browsers, and only a TURN relay server would have fixed that.)
//
// The room code is the shared secret: its hash names the topic, and it keys
// the AES-GCM encryption, so relays see only opaque blobs. The events are
// ephemeral (kinds 20000-29999), which relays pass on without storing.
//
// Relays may drop, repeat or reorder events, and one browser sends to all of
// them. So each side numbers its messages to the other, resends them until
// they are acknowledged, and delivers what it receives in order and once, as
// remote.js needs. A heartbeat tells each side whether the other is there; a
// new session (a reload) is a new opponent.

import { schnorr } from '@noble/secp256k1';

// Relays that passed ephemeral events along in testing, at 0.2-0.5 s.
export const RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://relay.snort.social',
  'wss://relay.angor.io',
  'wss://yabu.me',
  'wss://nostr-01.yakihonne.com',
];

const DEFAULTS = {
  relays: RELAYS,
  heartbeatMs: 4000,
  resendMs: 2500,
  peerTimeoutMs: 15000,
  noRelayMs: 10000, // report an error when no relay has connected for this long
  WebSocket: globalThis.WebSocket,
};

const utf8 = new TextEncoder();
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(text)));
const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const now = () => Math.floor(Date.now() / 1000);

/** One relay connection that reconnects with backoff and resubscribes. */
function relayConnection(url, WebSocket, filter, onEvent, onOpen) {
  let ws = null;
  let closed = false;
  let delay = 1000;
  const open = () => {
    if (closed) return;
    try {
      ws = new WebSocket(url);
    } catch {
      retry();
      return;
    }
    ws.onopen = () => {
      delay = 1000;
      ws.send(JSON.stringify(['REQ', 'game', { ...filter, since: now() - 30 }]));
      onOpen();
    };
    ws.onmessage = (m) => {
      try {
        const msg = JSON.parse(m.data);
        if (msg[0] === 'EVENT' && msg[2]) onEvent(msg[2]);
      } catch {
        // not JSON: ignore
      }
    };
    ws.onerror = () => {}; // onclose follows
    ws.onclose = () => {
      ws = null;
      retry();
    };
  };
  const retry = () => {
    if (closed) return;
    setTimeout(open, delay);
    delay = Math.min(delay * 2, 30000);
  };
  open();
  return {
    get open() { return ws?.readyState === 1; },
    send(text) {
      if (ws?.readyState === 1) ws.send(text);
    },
    close() {
      closed = true;
      ws?.close();
    },
  };
}

/**
 * Join room `code`. Calls `onPeer(true/false)` as the other player arrives
 * and goes, `onMessage(msg)` for each of its messages (in order, once), and
 * `onError(text)`. Resolves to { send(msg), close() }.
 */
export async function openRoom(code, { onPeer, onMessage, onError = () => {} }, options = {}) {
  const { relays, heartbeatMs, resendMs, peerTimeoutMs, noRelayMs, WebSocket } = { ...DEFAULTS, ...options };
  const topic = hex(await sha256(`areabot-topic:${code}`));
  const kind = 20000 + (parseInt(topic.slice(0, 8), 16) % 10000);
  const key = await crypto.subtle.importKey('raw', await sha256(`areabot-key:${code}`), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const { secretKey, publicKey } = schnorr.keygen();
  const pubkey = hex(publicKey);
  const session = hex(crypto.getRandomValues(new Uint8Array(8)));

  let peer = null; // { session, next, buffer, seen, here }: the other side
  let out = { next: 1, unacked: new Map() }; // this side's numbered messages to `peer`
  const gone = new Set(); // sessions that left or were replaced: late copies of their events are ignored
  let seen = new Set(); // event ids already handled (each relay delivers its own copy)
  let closed = false;

  async function publish(packet) {
    if (closed && !packet.bye) return;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, utf8.encode(JSON.stringify(packet))));
    const content = toBase64(new Uint8Array([...iv, ...data]));
    const createdAt = now();
    const tags = [['x', topic]];
    const id = await sha256(JSON.stringify([0, pubkey, createdAt, kind, tags, content]));
    const event = { id: hex(id), pubkey, created_at: createdAt, kind, tags, content, sig: hex(await schnorr.signAsync(id, secretKey)) };
    const text = JSON.stringify(['EVENT', event]);
    for (const r of conns) r.send(text);
  }

  /** Every packet says who sent it, to whom, and how many of their messages arrived. */
  const envelope = () => ({ s: session, t: peer?.session ?? null, a: peer ? peer.next - 1 : 0 });
  const heartbeat = () => publish(envelope());

  function send(msg) {
    const n = out.next++;
    out.unacked.set(n, msg);
    publish({ ...envelope(), n, m: msg });
  }

  function setHere(here) {
    if (!peer || peer.here === here) return;
    peer.here = here;
    onPeer(here);
  }

  async function receive(event) {
    if (event.kind !== kind || seen.has(event.id)) return;
    if (seen.size > 5000) seen = new Set();
    seen.add(event.id);
    let p;
    try {
      const bytes = fromBase64(event.content);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
      p = JSON.parse(new TextDecoder().decode(plain));
    } catch {
      return; // not from this room, or tampered with
    }
    if (closed || typeof p?.s !== 'string' || p.s === session || gone.has(p.s)) return;
    if (p.bye) {
      if (peer?.session === p.s) setHere(false);
      gone.add(p.s);
      return;
    }
    if (peer?.session !== p.s) {
      // Someone new: the other side reloaded, or arrived for the first time.
      if (peer) {
        gone.add(peer.session);
        setHere(false);
      }
      peer = { session: p.s, next: 1, buffer: new Map(), seen: 0, here: false };
      out = { next: 1, unacked: new Map() };
    }
    peer.seen = Date.now();
    setHere(true);
    if (p.t !== session) return; // addressed to an earlier session of ours, or to nobody yet
    for (const n of out.unacked.keys()) if (n <= p.a) out.unacked.delete(n);
    if (Number.isInteger(p.n)) {
      if (p.n >= peer.next) peer.buffer.set(p.n, p.m);
      while (peer.buffer.has(peer.next)) {
        const m = peer.buffer.get(peer.next);
        peer.buffer.delete(peer.next);
        peer.next++;
        onMessage(m);
      }
      heartbeat(); // acknowledge at once
    }
  }

  // A heartbeat as each relay connects, so the other side hears of this one at once.
  const conns = relays.map((url) => relayConnection(url, WebSocket, { kinds: [kind], '#x': [topic] }, receive, () => heartbeat()));

  let lastRelay = Date.now();
  let reported = false;
  const timers = [
    setInterval(heartbeat, heartbeatMs),
    setInterval(() => {
      for (const [n, m] of out.unacked) publish({ ...envelope(), n, m });
    }, resendMs),
    setInterval(() => {
      if (peer?.here && Date.now() - peer.seen > peerTimeoutMs) setHere(false);
      if (conns.some((c) => c.open)) {
        lastRelay = Date.now();
        reported = false;
      } else if (!reported && Date.now() - lastRelay > noRelayMs) {
        reported = true;
        onError('Could not reach any of the public Nostr relays that carry the game.');
      }
    }, Math.min(1000, peerTimeoutMs / 4)),
  ];
  heartbeat();

  function close() {
    if (closed) return;
    closed = true;
    timers.forEach(clearInterval);
    publish({ s: session, bye: true }).finally(() => setTimeout(() => conns.forEach((c) => c.close()), 100));
  }
  globalThis.addEventListener?.('pagehide', close);

  return { send, close };
}
