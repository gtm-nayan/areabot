// An encrypted broadcast channel over public Nostr relays: everyone who opens
// the same code hears what the others publish. No account, no server of ours,
// and it works on any network that can open a WebSocket to the relays. (A
// direct browser-to-browser WebRTC link, tried first, failed on some networks
// and browsers, and only a TURN relay server would have fixed that.)
//
// The code is the shared secret: its hash names the topic, and it keys the
// AES-GCM encryption, so relays see only opaque blobs. The events are
// ephemeral (kinds 20000-29999), which relays pass on without storing.
//
// Relays may drop, repeat or reorder events. This layer only removes repeats;
// room.ts adds reliable delivery between two players, and lobby.ts finds them.

import { getSharedSecret, schnorr } from '@noble/secp256k1';

/** What a channel carries: any JSON object. Nothing about its contents is certain. */
export type Packet = Record<string, unknown>;

export interface ChannelEvents {
  /** Each packet others publish, with the key that signed it (relays check signatures). */
  onPacket: (packet: Packet, pubkey: string) => void;
  /** As each relay connects. */
  onOpen?: () => void;
  onError?: (text: string) => void;
}

export interface ChannelOptions {
  relays?: string[];
  noRelayMs?: number;
  WebSocket?: typeof globalThis.WebSocket;
}

export interface Channel {
  pubkey: string;
  publish(packet: Packet): Promise<void>;
  /** A secret only the holder of `other`'s key can also compute (ECDH), as hex. */
  sharedSecret(other: string): string;
  close(lastPacket: Packet): void;
}

/** A Nostr event (NIP-01). */
export interface NostrEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  sig: string;
}

export interface NostrFilter {
  kinds: number[];
  '#x': string[];
  since?: number;
}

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
  noRelayMs: 10000, // report an error when no relay has connected for this long
  WebSocket: globalThis.WebSocket,
};

const utf8 = new TextEncoder();
export const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], (b) => parseInt(b, 16));
export const sha256 = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(text)));
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from([...atob(text)], (c) => c.charCodeAt(0));
const now = () => Math.floor(Date.now() / 1000);

/** One relay connection that reconnects with backoff and resubscribes. */
function relayConnection(
  url: string,
  WebSocket: typeof globalThis.WebSocket,
  filter: NostrFilter,
  onEvent: (event: NostrEvent) => void,
  onOpen: () => void,
) {
  let ws: WebSocket | null = null;
  let closed = false;
  let delay = 1000;
  const open = () => {
    if (closed) return;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      retry();
      return;
    }
    ws = socket;
    ws.onopen = () => {
      delay = 1000;
      socket.send(JSON.stringify(['REQ', 'game', { ...filter, since: now() - 30 }]));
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
    send(text: string) {
      if (ws?.readyState === 1) ws.send(text);
    },
    close() {
      closed = true;
      ws?.close();
    },
  };
}

/** Open channel `code`. */
export async function openChannel(
  code: string,
  { onPacket, onOpen = () => {}, onError = () => {} }: ChannelEvents,
  options: ChannelOptions = {},
): Promise<Channel> {
  const { relays, noRelayMs, WebSocket } = { ...DEFAULTS, ...options };
  const topic = hex(await sha256(`areabot-topic:${code}`));
  const kind = 20000 + (parseInt(topic.slice(0, 8), 16) % 10000);
  const key = await crypto.subtle.importKey('raw', await sha256(`areabot-key:${code}`), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const { secretKey, publicKey } = schnorr.keygen();
  const pubkey = hex(publicKey);
  let seen = new Set<string>(); // event ids already handled (each relay delivers its own copy)
  let closed = false;

  async function send(packet: Packet) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, utf8.encode(JSON.stringify(packet))));
    const content = toBase64(new Uint8Array([...iv, ...data]));
    const createdAt = now();
    const tags = [['x', topic]];
    const id = await sha256(JSON.stringify([0, pubkey, createdAt, kind, tags, content]));
    const event: NostrEvent = { id: hex(id), pubkey, created_at: createdAt, kind, tags, content, sig: hex(await schnorr.signAsync(id, secretKey)) };
    const text = JSON.stringify(['EVENT', event]);
    for (const r of conns) r.send(text);
  }

  async function receive(event: NostrEvent) {
    if (event.kind !== kind || event.pubkey === pubkey || seen.has(event.id)) return;
    if (seen.size > 5000) seen = new Set();
    seen.add(event.id);
    let packet;
    try {
      const bytes = fromBase64(event.content);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12));
      packet = JSON.parse(new TextDecoder().decode(plain));
    } catch {
      return; // not from this channel, or tampered with
    }
    if (!closed && packet && typeof packet === 'object') onPacket(packet, event.pubkey);
  }

  const conns = relays.map((url) => relayConnection(url, WebSocket, { kinds: [kind], '#x': [topic] }, receive, () => {
    if (!closed) onOpen();
  }));

  let lastRelay = Date.now();
  let reported = false;
  const timer = setInterval(() => {
    if (conns.some((c) => c.open)) {
      lastRelay = Date.now();
      reported = false;
    } else if (!reported && Date.now() - lastRelay > noRelayMs) {
      reported = true;
      onError('Could not reach any of the public Nostr relays that carry online games.');
    }
  }, Math.min(1000, noRelayMs / 4));

  return {
    pubkey,
    async publish(packet) {
      if (!closed) await send(packet);
    },
    sharedSecret: (other) => hex(getSharedSecret(secretKey, fromHex(`02${other}`)).slice(1)),
    close(lastPacket) {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      send(lastPacket).finally(() => setTimeout(() => conns.forEach((c) => c.close()), 100));
    },
  };
}
