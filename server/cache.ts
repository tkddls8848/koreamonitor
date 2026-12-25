/**
 * cached(key, ttl, run): the stored answer while it lives, else one run shared by everyone asking. An answer of
 * null is a failure and is kept for `failureTtlSeconds`; a thrown run is kept only when `errorTtlSeconds` is set.
 * When the store cannot keep an answer it is held in memory, so a broken disk does not mean asking again at once.
 */
import type { Store } from './store.ts';

export interface CacheOptions {
  readonly failureTtlSeconds?: number;
  readonly errorTtlSeconds?: number;
  /** A run that takes longer is given up on, so a hung request does not block the key for good. */
  readonly timeoutMs?: number;
}

export type Cached = <T>(key: string, ttlSeconds: number, run: () => Promise<T | null>, options?: CacheOptions) => Promise<T | null>;

const DEFAULT_TIMEOUT_MS = 30_000;

export function createCache(store: Pick<Store, 'get' | 'set'>, now: () => number = Date.now, log: (line: string) => void = (line) => console.warn(line)): Cached {
  const running = new Map<string, Promise<unknown>>();
  const unsaved = new Map<string, { readonly answer: unknown; readonly until: number }>();

  function read(key: string): { answer: unknown } | null {
    try {
      const stored = store.get(key) as { answer?: unknown } | null;
      if (stored && 'answer' in stored) return { answer: stored.answer };
    } catch (error) {
      log(`[cache] ${(error as Error).message}`);
    }
    const held = unsaved.get(key);
    return held && now() < held.until ? held : null;
  }

  function write(key: string, answer: unknown, ttlSeconds: number): void {
    if (ttlSeconds <= 0) return;
    try {
      store.set(key, { answer }, ttlSeconds);
      unsaved.delete(key);
    } catch (error) {
      log(`[cache] ${key} not stored (${(error as Error).message})`);
      unsaved.set(key, { answer, until: now() + ttlSeconds * 1000 });
    }
  }

  return async <T>(key: string, ttlSeconds: number, run: () => Promise<T | null>, options: CacheOptions = {}): Promise<T | null> => {
    const known = read(key);
    if (known) return known.answer as T | null;
    const current = running.get(key);
    if (current) return current as Promise<T | null>;
    const { failureTtlSeconds = ttlSeconds, errorTtlSeconds = 0, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${key} timed out`)), timeoutMs);
      timer.unref?.();
    });
    const started = Promise.race([run(), late]).then(
      (answer) => {
        write(key, answer ?? null, answer == null ? failureTtlSeconds : ttlSeconds);
        return answer;
      },
      (error: unknown) => {
        write(key, null, errorTtlSeconds);
        throw error;
      },
    ).finally(() => {
      clearTimeout(timer);
      running.delete(key);
    });
    running.set(key, started);
    return started;
  };
}
