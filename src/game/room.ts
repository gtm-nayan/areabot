// A room: two browsers exchanging messages over a Nostr channel (channel.ts).
//
// Relays may drop, repeat, reorder or replay events, and one browser sends to
// all of them. So each side numbers its messages to the other, resends them until
// they are acknowledged, and delivers what it receives in order and once, as
// remote.ts needs. A heartbeat tells each side whether the other is there; a
// new session (a reload) is a new opponent.

import { hex, openChannel, type Channel, type ChannelOptions, type Packet } from './channel.ts';

export interface RoomEvents {
  /** The other player arrived, or went. */
  onPeer: (here: boolean) => void;
  /** Each of its messages, in order and once. */
  onMessage: (msg: unknown) => void;
  onError?: (text: string) => void;
}

export interface Room {
  send(msg: unknown): void;
  close(): void;
}

export interface RoomOptions extends ChannelOptions {
  heartbeatMs?: number;
  resendMs?: number;
  peerTimeoutMs?: number;
}

/** The other side. */
interface Peer {
  session: string;
  next: number; // of its messages, the number to deliver next
  buffer: Map<number, unknown>; // those that arrived early
  seen: number;
  here: boolean;
}

const DEFAULTS = {
  heartbeatMs: 4000,
  resendMs: 2500,
  peerTimeoutMs: 15000,
};

/** Join room `code`. */
export async function openRoom(code: string, { onPeer, onMessage, onError }: RoomEvents, options: RoomOptions = {}): Promise<Room> {
  const { heartbeatMs, resendMs, peerTimeoutMs } = { ...DEFAULTS, ...options };
  const session = hex(crypto.getRandomValues(new Uint8Array(8)));

  let peer: Peer | null = null;
  let out = { next: 1, unacked: new Map<number, unknown>() }; // this side's numbered messages to `peer`
  const gone = new Set<string>(); // sessions that left or were replaced: late copies of their events are ignored
  let lastSent = 0;
  let closed = false;
  let channel: Channel | null = null;

  function publish(packet: Packet) {
    lastSent = Date.now();
    channel?.publish(packet);
  }

  /** Every packet says who sent it, to whom, and how many of their messages arrived. */
  const envelope = () => ({ s: session, t: peer?.session ?? null, a: peer ? peer.next - 1 : 0 });
  const heartbeat = () => publish(envelope());

  function send(msg: unknown) {
    const n = out.next++;
    out.unacked.set(n, msg);
    publish({ ...envelope(), n, m: msg });
  }

  function setHere(here: boolean) {
    if (!peer || peer.here === here) return;
    peer.here = here;
    onPeer(here);
  }

  function receive(p: Packet) {
    if (closed || typeof p.s !== 'string' || p.s === session || gone.has(p.s)) return;
    if (p.bye) {
      if (peer?.session === p.s) setHere(false);
      gone.add(p.s);
      return;
    }
    if (peer?.session !== p.s) {
      // Someone new: the other side reloaded, or arrived for the first time.
      // Or a relay is replaying a session that has ended, even this side's
      // own before a reload. Only a live one can answer this session by name,
      // so greet it, and wait for that.
      if (p.t !== session) {
        publish({ s: session, t: p.s, a: 0 });
        return;
      }
      if (peer) {
        gone.add(peer.session);
        setHere(false);
      }
      peer = { session: p.s, next: 1, buffer: new Map(), seen: 0, here: false };
      out = { next: 1, unacked: new Map() };
      heartbeat(); // the answer it may be waiting for
    }
    peer.seen = Date.now();
    setHere(true);
    if (closed) return; // onPeer may have closed the room
    // Browsers slow a hidden tab's timers to one a minute, but not its
    // messages: answering keeps this side present while the tab is hidden.
    const overdue = Date.now() - lastSent > heartbeatMs;
    if (p.t !== session) { // sent before it heard of this session
      if (overdue) heartbeat();
      return;
    }
    for (const n of out.unacked.keys()) if (n <= Number(p.a)) out.unacked.delete(n);
    if (typeof p.n === 'number' && Number.isInteger(p.n)) {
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
    channel?.close({ s: session, bye: true });
  }
  globalThis.addEventListener?.('pagehide', close);

  return { send, close };
}
