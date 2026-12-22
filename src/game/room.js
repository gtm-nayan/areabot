// A room: two browsers exchanging messages over a Nostr channel (channel.js).
//
// Relays may drop, repeat or reorder events, and one browser sends to all of
// them. So each side numbers its messages to the other, resends them until
// they are acknowledged, and delivers what it receives in order and once, as
// remote.js needs. A heartbeat tells each side whether the other is there; a
// new session (a reload) is a new opponent.

import { hex, openChannel } from './channel.js';

const DEFAULTS = {
  heartbeatMs: 4000,
  resendMs: 2500,
  peerTimeoutMs: 15000,
};

/**
 * Join room `code`. Calls `onPeer(true/false)` as the other player arrives
 * and goes, `onMessage(msg)` for each of its messages (in order, once), and
 * `onError(text)`. Resolves to { send(msg), close() }. `options` can also
 * hold the channel's.
 */
export async function openRoom(code, { onPeer, onMessage, onError }, options = {}) {
  const { heartbeatMs, resendMs, peerTimeoutMs } = { ...DEFAULTS, ...options };
  const session = hex(crypto.getRandomValues(new Uint8Array(8)));

  let peer = null; // { session, next, buffer, seen, here }: the other side
  let out = { next: 1, unacked: new Map() }; // this side's numbered messages to `peer`
  const gone = new Set(); // sessions that left or were replaced: late copies of their events are ignored
  let lastSent = 0;
  let closed = false;
  let channel = null;

  function publish(packet) {
    lastSent = Date.now();
    channel?.publish(packet);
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

  function receive(p) {
    if (closed || typeof p.s !== 'string' || p.s === session || gone.has(p.s)) return;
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
    if (closed) return; // onPeer may have closed the room
    // Browsers slow a hidden tab's timers to one a minute, but not its
    // messages: answering keeps this side present while the tab is hidden.
    const overdue = Date.now() - lastSent > heartbeatMs;
    if (p.t !== session) { // addressed to an earlier session of ours, or to nobody yet
      if (overdue) heartbeat();
      return;
    }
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
    } else if (overdue) heartbeat();
  }

  // A heartbeat as each relay connects, so the other side hears of this one at once.
  channel = await openChannel(code, { onPacket: receive, onOpen: heartbeat, onError }, options);

  const timers = [
    setInterval(heartbeat, heartbeatMs),
    setInterval(() => {
      for (const [n, m] of out.unacked) publish({ ...envelope(), n, m });
    }, resendMs),
    setInterval(() => {
      if (peer?.here && Date.now() - peer.seen > peerTimeoutMs) setHere(false);
    }, Math.min(1000, peerTimeoutMs / 4)),
  ];

  function close() {
    if (closed) return;
    closed = true;
    timers.forEach(clearInterval);
    globalThis.removeEventListener?.('pagehide', close);
    channel.close({ s: session, bye: true });
  }
  globalThis.addEventListener?.('pagehide', close);

  return { send, close };
}
