/**
 * The server's data on disk: one JSON file per key under `.personal/store/`, shared by the running server and the
 * collect command. Nothing is held in memory, so what one process writes the other reads at once.
 *
 *  - A file is written beside its place and renamed over it, so a killed process never leaves half a file.
 *  - A file that cannot be read as an entry is reported and moved aside (`*.unreadable-<time>`), never overwritten.
 *  - A file that cannot be opened is an error, never "no data".
 *  - An expired entry is removed when it is met, and by `sweep`.
 */
import { closeSync, fsyncSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

interface Entry {
  readonly expiresAt: number | null;
  readonly value: unknown;
}

const SUFFIX = '.json';
/** A temporary file this old was left by a killed process. */
const ABANDONED_MS = 10 * 60_000;
/** Names Windows will not give a file, whatever the extension. */
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/;

const escapeCharacter = (character: string): string =>
  [...Buffer.from(character, 'utf8')].map((byte) => `=${byte.toString(16).padStart(2, '0')}`).join('');

/** `:` becomes `~`; everything a Windows file name cannot keep apart (also capitals) becomes `=xx`. */
export function fileNameForKey(key: string): string {
  if (!key) throw new Error('empty store key');
  let name = key.replace(/[^a-z0-9_.,:-]/gu, escapeCharacter).replaceAll(':', '~');
  if (name.startsWith('.') || DEVICE.test(name)) name = escapeCharacter(name.slice(0, 1)) + name.slice(1);
  if (name.length > 180) throw new Error('store key is too long');
  return name + SUFFIX;
}

/** The key of a store file name; null for a file that is not an entry. */
export function keyForFileName(name: string): string | null {
  if (!name.endsWith(SUFFIX)) return null;
  const bytes = name.slice(0, -SUFFIX.length).replaceAll('~', ':')
    .replace(/=([0-9a-f]{2})/g, (_all, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
  return Buffer.from(bytes, 'latin1').toString('utf8');
}

const code = (error: unknown): string => (error as NodeJS.ErrnoException)?.code ?? '';

/** Windows refuses a rename for a moment while another process (or a virus scanner) holds the target. */
function rename(from: string, to: string): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (attempt >= 100 || !['EPERM', 'EACCES', 'EBUSY'].includes(code(error))) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
}

function temporaryFile(target: string, data: string | Uint8Array): string {
  const temporary = `${target}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const handle = openSync(temporary, 'wx');
  try {
    writeFileSync(handle, data);
    fsyncSync(handle);
  } finally {
    closeSync(handle);
  }
  return temporary;
}

export function writeFileAtomic(file: string, data: string | Uint8Array): void {
  const temporary = temporaryFile(file, data);
  try {
    rename(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

export interface StoreOptions {
  readonly now?: () => number;
  readonly log?: (line: string) => void;
}

export interface Store {
  /** The value, or null when there is none or it has expired. */
  get(key: string): unknown;
  set(key: string, value: unknown, ttlSeconds?: number): void;
  /** True when this caller created the key. */
  setIfAbsent(key: string, value: unknown, ttlSeconds: number): boolean;
  /** Gives an existing entry a new lifetime. */
  expire(key: string, ttlSeconds: number): void;
  delete(key: string): void;
  keys(): string[];
  /** Removes expired entries and what killed writes left behind. */
  sweep(): void;
}

export function openStore(directory: string, { now = Date.now, log = (line: string) => console.warn(line) }: StoreOptions = {}): Store {
  mkdirSync(directory, { recursive: true });
  const fileOf = (key: string): string => path.join(directory, fileNameForKey(key));
  const encode = (value: unknown, ttlSeconds?: number): string =>
    JSON.stringify({ expiresAt: ttlSeconds === undefined ? null : now() + ttlSeconds * 1000, value: value ?? null });
  const expired = (entry: Entry): boolean => entry.expiresAt !== null && entry.expiresAt <= now();

  /** The entry in a file, expired or not; null when there is no file. */
  function read(file: string): Entry | null {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch (error) {
      if (code(error) === 'ENOENT') return null;
      throw new Error(`store: ${path.basename(file)} cannot be opened (${code(error)})`);
    }
    try {
      const entry = JSON.parse(text) as Entry;
      if (entry && (entry.expiresAt === null || typeof entry.expiresAt === 'number') && 'value' in entry) return entry;
    } catch { /* reported below */ }
    const aside = `${file}.unreadable-${now()}`;
    rename(file, aside);
    log(`[store] ${path.basename(file)} could not be read; moved aside as ${path.basename(aside)}`);
    return null;
  }

  function live(file: string): Entry | null {
    const entry = read(file);
    if (entry && expired(entry)) {
      rmSync(file, { force: true });
      return null;
    }
    return entry;
  }

  return {
    get: (key) => live(fileOf(key))?.value ?? null,
    set(key, value, ttlSeconds) {
      writeFileAtomic(fileOf(key), encode(value, ttlSeconds));
    },
    setIfAbsent(key, value, ttlSeconds) {
      const file = fileOf(key);
      const temporary = temporaryFile(file, encode(value, ttlSeconds));
      try {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            // A link is made whole or not at all, and never over an existing file.
            linkSync(temporary, file);
            return true;
          } catch (error) {
            if (code(error) !== 'EEXIST') throw error;
          }
          if (live(file)) return false;
        }
        return false;
      } finally {
        rmSync(temporary, { force: true });
      }
    },
    expire(key, ttlSeconds) {
      const entry = live(fileOf(key));
      if (entry) writeFileAtomic(fileOf(key), encode(entry.value, ttlSeconds));
    },
    delete(key) {
      rmSync(fileOf(key), { force: true });
    },
    keys: () => readdirSync(directory).map(keyForFileName).filter((key): key is string => key !== null),
    sweep() {
      for (const name of readdirSync(directory)) {
        const file = path.join(directory, name);
        try {
          if (name.endsWith(SUFFIX)) live(file);
          else if (name.endsWith('.tmp') && now() - statSync(file).mtimeMs > ABANDONED_MS) rmSync(file, { force: true });
        } catch (error) {
          log(`[store] ${name} was not swept (${(error as Error).message})`);
        }
      }
    },
  };
}
