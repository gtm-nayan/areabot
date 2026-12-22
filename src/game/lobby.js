// Random matchmaking with no server: everyone looking for a game announces
// itself on one shared Nostr channel (channel.js), and pairs form there.
//
// Each announcement says who the sender wants to play (`want`) and whether it
// has settled on them (`sure`). Everyone wants the smallest id that is still
// free, so the views converge: the two smallest want each other, then the
// next two. (Someone who has already settled on you comes first, though:
// without that, late arrivals kept breaking up pairs that were forming.) Two
// that want each other settle, and meet in a room whose code both compute
// from their keys (ECDH), so others in the lobby can't join it.
//
// Relays drop and delay announcements, so one side may settle while the other
// changes its mind. A side that has settled therefore stays in the lobby
// until the caller reports that the two met in the room (close), and goes
// back to looking if its partner turns elsewhere or never shows up.

import { hex, openChannel, sha256 } from './channel.js';

const DEFAULTS = {
  lobby: 'v1', // only the same lobby name (and protocol) is matched
  announceMs: 2500,
  expireMs: 9000, // forget someone not heard from for this long
  meetMs: 20000, // give up on a partner that doesn't show up in the room
  avoidMs: 60000, // then don't pick them again for this long
};
const MAX_OTHERS = 500;

/**
 * Look for an opponent. Calls `onMatch(code)` with the room to meet in,
 * `onLost()` if that partner falls through (the search goes on by itself),
 * `onCount(n)` with how many others are looking, and `onError(text)`.
 * Resolves to { id, close() }; close it once the two have met, or to give up.
 */
export async function openLobby({ onMatch, onLost = () => {}, onCount = () => {}, onError }, options = {}) {
  const { lobby, announceMs, expireMs, meetMs, avoidMs } = { ...DEFAULTS, ...options };
  const others = new Map(); // id -> { n, want, sure, seen }
  const gone = new Set(); // ids that left: late copies of their announcements are ignored
  const avoid = new Map(); // id -> until when
  let want = null;
  let partner = null; // { id, since } once settled
  let n = 0;
  let lastSent = 0;
  let count = null;
  let closed = false;
  let channel = null;

  function announce() {
    if (!channel) return;
    lastSent = Date.now();
    channel.publish({ n: ++n, want, sure: !!partner });
  }

  function release(ms) {
    if (ms) avoid.set(partner.id, Date.now() + ms);
    partner = null;
    onLost();
  }

  async function settle(id) {
    let secret;
    try {
      secret = channel.sharedSecret(id);
    } catch {
      avoid.set(id, Infinity); // not a valid key
      return;
    }
    const mine = { id, since: Date.now() };
    partner = mine;
    const code = hex(await sha256(`areabot-match:${secret}`)).slice(0, 32);
    if (!closed && partner === mine) onMatch(code);
  }

  /** Reconsider who to play, and say so if anything changed. */
  function update() {
    if (closed || !channel) return;
    const me = channel.pubkey;
    const t = Date.now();
    const before = `${want}:${!!partner}`;
    for (const [id, o] of others) if (id !== partner?.id && t - o.seen > expireMs) others.delete(id);
    for (const [id, until] of avoid) if (t > until) avoid.delete(id);
    if (partner && others.get(partner.id)?.want !== me) release(0);
    else if (partner && t - partner.since > meetMs) release(avoidMs);
    if (!partner) {
      const free = [...others].filter(([id, o]) => !avoid.has(id) && !(o.sure && o.want !== me)).map(([id]) => id).sort();
      want = free.find((id) => others.get(id).sure) ?? free[0] ?? null; // `sure` here: settled on this side
      if (want && others.get(want).want === me) settle(want);
    }
    if (`${want}:${!!partner}` !== before) announce();
    const looking = [...others.values()].filter((o) => !o.sure).length;
    if (looking !== count) {
      count = looking;
      onCount(looking);
    }
  }

  function receive(p, id) {
    if (closed || gone.has(id) || !Number.isInteger(p.n)) return;
    const known = others.get(id);
    if (known ? known.n >= p.n : others.size >= MAX_OTHERS) return;
    if (p.bye) {
      gone.add(id);
      // A partner leaves the lobby once it has met this side in the room, so
      // its goodbye there is no change of mind.
      if (!(partner?.id === id && p.want === channel?.pubkey)) others.delete(id);
    } else {
      others.set(id, { n: p.n, want: typeof p.want === 'string' ? p.want : null, sure: p.sure === true, seen: Date.now() });
    }
    update();
    // Hidden tabs' timers slow to one a minute, but not their messages:
    // answering keeps this side visible to others while its tab is hidden.
    if (Date.now() - lastSent > announceMs) announce();
  }

  channel = await openChannel(`lobby-${lobby}`, { onPacket: receive, onOpen: announce, onError }, options);
  const timer = setInterval(() => {
    update();
    announce();
  }, announceMs);

  function close() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    globalThis.removeEventListener?.('pagehide', close);
    channel.close({ n: ++n, want: partner ? partner.id : null, bye: true });
  }
  globalThis.addEventListener?.('pagehide', close);
  onCount(count ??= 0);

  return { id: channel.pubkey, close };
}
