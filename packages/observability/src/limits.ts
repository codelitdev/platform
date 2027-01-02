export type Clock = { now(): Date };

export function createDedupe(options: {
  ttlMs: number;
  maxKeys: number;
  clock: Clock;
}) {
  const fingerprints = new Map<string, number>();
  return {
    shouldSkip(fingerprint: string): boolean {
      const now = options.clock.now().getTime();
      const expiry = fingerprints.get(fingerprint);
      if (expiry && expiry > now) return true;
      if (fingerprints.size >= options.maxKeys) fingerprints.clear();
      fingerprints.set(fingerprint, now + options.ttlMs);
      return false;
    },
    size(): number {
      return fingerprints.size;
    },
  };
}

/**
 * Counts how often each key is let through per UTC day. `take` says whether
 * this one may be sent, and how many were held back since the last one sent.
 */
export function createDailyCap(options: {
  perDay: number;
  maxKeys: number;
  clock: Clock;
}) {
  const keys = new Map<string, { day: number; sent: number; skipped: number }>();
  const entry = (key: string) => {
    const day = Math.floor(options.clock.now().getTime() / 86_400_000);
    let current = keys.get(key);
    if (!current) {
      if (keys.size >= options.maxKeys) keys.clear();
      current = { day, sent: 0, skipped: 0 };
      keys.set(key, current);
    } else if (current.day !== day) {
      current.day = day;
      current.sent = 0;
    }
    return current;
  };
  return {
    /** Counts one that something else held back, such as the dedupe. */
    skip(key: string) {
      entry(key).skipped += 1;
    },
    take(key: string): { send: boolean; skipped: number } {
      const current = entry(key);
      if (current.sent >= options.perDay) {
        current.skipped += 1;
        return { send: false, skipped: 0 };
      }
      const { skipped } = current;
      current.sent += 1;
      current.skipped = 0;
      return { send: true, skipped };
    },
  };
}

export function createSourceCap(options: { perSource: number; clock: Clock }) {
  const windows = new Map<string, { minute: number; count: number }>();
  return {
    isLimited(source: string): boolean {
      const minute = Math.floor(options.clock.now().getTime() / 60_000);
      const current = windows.get(source);
      if (!current || current.minute !== minute) {
        windows.set(source, { minute, count: 1 });
        return false;
      }
      if (current.count >= options.perSource) return true;
      current.count += 1;
      return false;
    },
  };
}
