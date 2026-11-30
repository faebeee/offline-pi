/**
 * A hybrid logical clock (HLC): a timestamp that orders changes across
 * instances even when their wall clocks disagree (a Pi has no real-time
 * clock and can be off by days while offline). Written as one string,
 * "<ms, 13 digits>-<counter, 4 digits>-<instance id>", so comparing two of
 * them as strings orders them: the physical time first, then the counter,
 * then the instance id as a tie-break.
 */
export type Hlc = string;

const PATTERN = /^(\d{13})-(\d{4})-([0-9a-f-]{8,64})$/;

export function parseHlc(hlc: string): { ms: number; counter: number; node: string } | null {
  const m = PATTERN.exec(hlc);
  return m ? { ms: Number(m[1]), counter: Number(m[2]), node: m[3] } : null;
}

export function formatHlc(ms: number, counter: number, node: string): Hlc {
  return `${String(ms).padStart(13, '0')}-${String(counter).padStart(4, '0')}-${node}`;
}

/**
 * How far ahead of this instance's wall clock a remote change may be. A
 * Pi without a real-time clock can be days behind, so this is generous; it
 * stops a peer that stamps a change years ahead, which would make it win
 * against every later edit here for good.
 */
export const MAX_REMOTE_AHEAD_MS = 30 * 86_400_000;

/** A well-formed remote HLC that is not too far in the future (MAX_REMOTE_AHEAD_MS). */
export function plausibleHlc(hlc: unknown, wallMs: number = Date.now()): hlc is Hlc {
  if (typeof hlc !== 'string') return false;
  const p = parseHlc(hlc);
  return !!p && p.ms <= wallMs + MAX_REMOTE_AHEAD_MS;
}

/** <0: a happened before b, 0: the same, >0: after. */
export function compareHlc(a: Hlc, b: Hlc): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** An HLC for a change made at unix SECONDS (records from before sync existed). */
export function hlcFromSeconds(seconds: number, node: string): Hlc {
  return formatHlc(Math.max(0, Math.floor(seconds * 1000)), 0, node);
}

/**
 * The clock of one instance: now() for every local change, receive() for
 * every remote timestamp merged in, so the next local change sorts after
 * everything this instance has seen.
 */
export class HybridClock {
  private ms = 0;
  private counter = 0;

  constructor(
    readonly node: string,
    private readonly wall: () => number = Date.now,
  ) {}

  now(): Hlc {
    const wall = this.wall();
    if (wall > this.ms) {
      this.ms = wall;
      this.counter = 0;
    } else {
      this.counter += 1;
      if (this.counter > 9999) {
        // more than 10000 changes in one millisecond: borrow the next one
        this.ms += 1;
        this.counter = 0;
      }
    }
    return formatHlc(this.ms, this.counter, this.node);
  }

  /** Takes a remote timestamp into account; ignores malformed ones. */
  receive(remote: Hlc): void {
    const r = parseHlc(remote);
    if (!r) return;
    // never jump more than a day ahead of the own wall clock: a peer with a
    // clock far in the future must not drag every later change along
    const ms = Math.min(r.ms, this.wall() + 86_400_000);
    if (ms > this.ms) {
      this.ms = ms;
      this.counter = r.counter;
    } else if (ms === this.ms && r.counter > this.counter) {
      this.counter = r.counter;
    }
  }
}
