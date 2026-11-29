import { mapsJob, mapsJobs, type Job } from "@outpost/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSocket, useSocketEvent } from "../../app/realtime";
import { isJobFinished } from "./lib";

/**
 * Follows one maps job (download, setup or a sync's import) over core's /maps socket. Returns
 * the latest snapshot and `track` to switch to another job. A job survives a
 * page reload, so on load it reattaches to whatever still runs.
 */
/** How often to look for a job started elsewhere (a sync import) while none runs. */
const IDLE_POLL_MS = 15_000;

export function useJob(enabled: boolean, onFinished?: (job: Job) => void) {
  const [job, setJob] = useState<Job | null>(null);
  const current = useRef<Job | null>(null);
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;
  const { socket, connected } = useSocket("/maps");

  /** Takes a snapshot of the tracked job, ignoring stale or foreign ones. */
  const apply = useCallback((next: Job) => {
    const prev = current.current;
    if (!prev || prev.id !== next.id) return;
    if (next.updatedAt < prev.updatedAt) return;
    current.current = next;
    setJob(next);
    if (!isJobFinished(prev) && isJobFinished(next)) finishedRef.current?.(next);
  }, []);

  const track = useCallback((next: Job | null) => {
    current.current = next;
    setJob(next);
  }, []);

  useSocketEvent("/maps", "job", apply);

  // Watch while the job runs; again after a reconnect (core forgets the room).
  const watchId = job && !isJobFinished(job) ? job.id : null;
  useEffect(() => {
    if (!socket || !connected || !watchId) return;
    socket.emit("watchJob", watchId);
    // core only forwards changes: catch up on what happened meanwhile
    mapsJob(watchId).then(apply, () => undefined);
    return () => {
      if (socket.connected) socket.emit("unwatchJob", watchId);
    };
  }, [socket, connected, watchId, apply]);

  // On load, reattach to whatever still runs. While nothing runs, look again
  // now and then: a sync imports regions as jobs core starts by itself
  // (type "import"), and the region list should refresh when they finish.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const look = () => {
      if (current.current && !isJobFinished(current.current)) return;
      mapsJobs()
        .then(({ jobs }) => {
          if (cancelled) return;
          const now = current.current;
          if (now && !isJobFinished(now)) return;
          const running = jobs.find((j) => !isJobFinished(j) && j.id !== now?.id);
          if (running) track(running);
        })
        .catch(() => {
          // the screen surfaces connection errors
        });
    };
    look();
    const timer = setInterval(look, IDLE_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [enabled, track]);

  return { job, track };
}
