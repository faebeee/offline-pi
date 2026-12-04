import { existsSync } from 'node:fs';

/**
 * Core restarting itself (after a restore is staged): main.ts registers how
 * to stop cleanly, and the exit code is not 0, so whatever runs core starts
 * it again: Podman (`restart: on-failure`) or systemd (outpost.service,
 * `Restart=on-failure`). Run by hand (development, `nohup` without a
 * systemd user manager) nothing would, so it is not offered there.
 */
export const RESTART_EXIT_CODE = 75;

let stop: (() => Promise<void>) | null = null;

export function onRestartRequest(fn: () => Promise<void>): void {
  stop = fn;
}

/** Something will start core again after it exits. */
export function canRestartItself(): boolean {
  return !!stop && (existsSync('/run/.containerenv') || !!process.env.INVOCATION_ID);
}

/** Stops core cleanly and exits so it is started again; false when it can't. */
export function requestRestart(): boolean {
  if (!canRestartItself()) return false;
  const run = stop!;
  void run()
    .catch(() => undefined)
    .finally(() => process.exit(RESTART_EXIT_CODE));
  return true;
}
