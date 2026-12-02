import { Injectable } from '@nestjs/common';
import { rm } from 'node:fs/promises';
import { run, wait } from './files';
import { MAPS_PATHS } from './paths';

export type ExtractOptions = {
  /** the archive to cut from (a URL: the range cache in front of the planet build) */
  source: string;
  outFile: string;
  /** GeoJSON boundary */
  regionFile: string;
  minzoom: number;
  maxzoom: number;
};

export type ExtractEstimate = { archiveBytes: number; transferBytes: number };

export type ExtractHooks = {
  signal?: AbortSignal;
  onLog?: (chunk: string) => void;
};

/**
 * go-pmtiles talks HTTP/2 to a CDN that now and then resets a stream during
 * a long extract; HTTP/1.1 doesn't have that failure mode, so force it (it
 * only matters when the source is not the local range cache).
 */
const PMTILES_ENV = { GODEBUG: [process.env.GODEBUG, 'http2client=0'].filter(Boolean).join(',') };

/** How often an extract is tried before the download fails. */
const EXTRACT_ATTEMPTS = 3;

/** Failures of the connection rather than of the request: worth another try. */
const TRANSIENT =
  /stream error|HTTP error: 50\d|PROTOCOL_ERROR|GOAWAY|connection reset|broken pipe|unexpected EOF|i\/o timeout|TLS handshake timeout|timeout awaiting|server closed|status(?: code)?:? 5\d\d/i;

const isTransient = (err: unknown) => TRANSIENT.test(err instanceof Error ? err.message : String(err));

/** The size figures of `pmtiles extract --dry-run`. */
export function parseDryRun(output: string): ExtractEstimate {
  const toBytes = (value: string, unit: string) => Number(value) * ({ B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 }[unit.toUpperCase()] ?? 1);
  const line = /transferred ([\d.]+) (\w+).*archive size of ([\d.]+) (\w+)/.exec(output);
  if (!line) return { archiveBytes: 0, transferBytes: 0 };
  return { transferBytes: toBytes(line[1], line[2]), archiveBytes: toBytes(line[3], line[4]) };
}

/**
 * The go-pmtiles CLI (MAPS: PMTILES_BIN, in core's image), which does the
 * range-request extraction. Always a child process, never through a shell.
 */
@Injectable()
export class PmtilesService {
  private versionCache?: Promise<string | undefined>;

  /** Its version, or undefined when the binary is missing or broken (asked once, then remembered while it works). */
  version(): Promise<string | undefined> {
    if (!this.versionCache) {
      this.versionCache = run(MAPS_PATHS.pmtilesBin, ['version'])
        .then((out) => out.trim() || 'unknown')
        .catch(() => {
          this.versionCache = undefined;
          return undefined;
        });
    }
    return this.versionCache;
  }

  async isInstalled(): Promise<boolean> {
    return (await this.version()) !== undefined;
  }

  /** What the extract would cost, without downloading tiles. */
  async estimate(options: ExtractOptions, hooks: ExtractHooks = {}): Promise<ExtractEstimate> {
    const output = await run(MAPS_PATHS.pmtilesBin, [...args(options), '--dry-run'], {
      env: PMTILES_ENV,
      signal: hooks.signal,
      onOutput: (chunk) => hooks.onLog?.(chunk),
    });
    return parseDryRun(output);
  }

  /**
   * Runs the real extract, again (up to EXTRACT_ATTEMPTS times) after a
   * dropped connection: go-pmtiles can't resume, but region downloads read
   * the build through the range cache, so a new run replays what was
   * fetched from disk.
   */
  async extract(options: ExtractOptions, hooks: ExtractHooks = {}): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await run(MAPS_PATHS.pmtilesBin, args(options), { env: PMTILES_ENV, signal: hooks.signal, onOutput: (chunk) => hooks.onLog?.(chunk) });
        return;
      } catch (err) {
        if (hooks.signal?.aborted || attempt >= EXTRACT_ATTEMPTS || !isTransient(err)) throw err;
        const pause = attempt * 10;
        hooks.onLog?.(`\nextract interrupted (attempt ${attempt} of ${EXTRACT_ATTEMPTS}), running it again in ${pause} s\n`);
        await rm(options.outFile, { force: true });
        await wait(pause * 1000, hooks.signal);
      }
    }
  }
}

function args(o: ExtractOptions): string[] {
  return ['extract', o.source, o.outFile, `--region=${o.regionFile}`, `--maxzoom=${o.maxzoom}`, `--minzoom=${o.minzoom}`];
}
