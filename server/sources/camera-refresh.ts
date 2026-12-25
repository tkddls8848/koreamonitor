// Keeps the stored road camera list (road:cctv:v1) no older than a day while the server runs: three requests to the
// agencies (two ITS lists, one UTIC spreadsheet), which UTIC allows once a day.
//
// One attempt at a time. After a failure it waits 1 h, then 2 h, 4 h ... up to 12 h, so a rejected key or a down
// agency is not asked again every half hour. Nothing runs without at least one of the two keys.

const HOUR = 60 * 60_000;

export const ROAD_CAMERA_MAX_AGE_MS = 24 * HOUR;
export const ROAD_CAMERA_CHECK_EVERY_MS = 30 * 60_000;
export const ROAD_CAMERA_FIRST_PAUSE_MS = HOUR;
export const ROAD_CAMERA_MAX_PAUSE_MS = 12 * HOUR;
/** Three requests of at most 45 s each and the store writes: far longer than a healthy run. */
export const ROAD_CAMERA_RUN_TIMEOUT_MS = 6 * 60_000;

export const roadCameraFailurePause = (failures: number): number =>
  Math.min(ROAD_CAMERA_MAX_PAUSE_MS, ROAD_CAMERA_FIRST_PAUSE_MS * 2 ** Math.max(0, failures - 1));

export interface RefresherOptions {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Collects and stores the list; rejects when it could not. `signal` abandons the run. */
  readonly run: (signal: AbortSignal) => Promise<unknown>;
  /** When the stored list was collected (epoch ms, 0 when never); throws when the store cannot be read. */
  readonly readFetchedAt: () => number;
  readonly now?: () => number;
  readonly log?: Pick<Console, 'log' | 'warn'>;
  readonly schedule?: boolean;
  readonly checkEveryMs?: number;
  readonly firstCheckDelayMs?: number;
  readonly runTimeoutMs?: number;
}

export type RefreshOutcome = 'closed' | 'running' | 'no keys' | 'paused' | 'store unreadable' | 'fresh' | 'refreshed' | 'failed';

export function startRoadCameraRefresher({
  env,
  run,
  readFetchedAt,
  now = Date.now,
  log = console,
  schedule = true,
  checkEveryMs = ROAD_CAMERA_CHECK_EVERY_MS,
  firstCheckDelayMs = 60_000,
  runTimeoutMs = ROAD_CAMERA_RUN_TIMEOUT_MS,
}: RefresherOptions) {
  let running: Promise<string> | null = null;
  let abort: AbortController | null = null;
  let failures = 0;
  let pausedUntil = 0;
  let closed = false;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const hasKey = (name: string): boolean => String(env[name] ?? '').trim() !== '';

  /** '' for a run that worked, else why it did not. */
  async function attempt(): Promise<string> {
    const controller = new AbortController();
    abort = controller;
    const timer = setTimeout(() => controller.abort(new Error('timed out')), runTimeoutMs);
    timer.unref?.();
    const abandoned = new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
    });
    try {
      await Promise.race([run(controller.signal), abandoned]);
      return '';
    } catch (error) {
      return (error as Error).message;
    } finally {
      clearTimeout(timer);
      abort = null;
    }
  }

  /** One look at the list's age; collects when it is due. Resolves to what happened. */
  async function check(): Promise<RefreshOutcome> {
    if (closed) return 'closed';
    if (running) return 'running';
    if (!hasKey('ITS_API_KEY') && !hasKey('UTIC_API_KEY')) return 'no keys';
    if (now() < pausedUntil) return 'paused';
    let fetchedAt: number;
    try {
      fetchedAt = readFetchedAt();
    } catch {
      return 'store unreadable';
    }
    if (fetchedAt > 0 && now() - fetchedAt <= ROAD_CAMERA_MAX_AGE_MS) return 'fresh';
    log.log('도로 CCTV 목록이 24시간이 지나 새로 받습니다.');
    running = attempt();
    const why = await running;
    running = null;
    if (!why) {
      failures = 0;
      return 'refreshed';
    }
    failures += 1;
    pausedUntil = now() + roadCameraFailurePause(failures);
    log.warn(`도로 CCTV 목록 갱신에 실패했습니다(${why}). ${roadCameraFailurePause(failures) / HOUR}시간 뒤에 다시 시도합니다.`);
    return 'failed';
  }

  if (schedule) {
    const first = setTimeout(() => { void check(); }, firstCheckDelayMs);
    const every = setInterval(() => { void check(); }, checkEveryMs);
    first.unref?.();
    every.unref?.();
    timers.push(first, every);
  }

  return {
    check,
    async close(): Promise<void> {
      closed = true;
      for (const timer of timers) clearTimeout(timer);
      abort?.abort(new Error('closed'));
      await running;
    },
  };
}
