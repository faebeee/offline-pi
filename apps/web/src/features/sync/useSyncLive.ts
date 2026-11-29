import {
  getSuppliesPeersQueryKey,
  getSyncLocalQueryKey,
  getSyncStatusQueryKey,
  useSyncStatus,
  type RunState,
  type SyncStatus,
} from "@outpost/api-client";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { useSocketEvent } from "../../app/realtime";

/** Puts a RunState into the status query (from a mutation or the socket). */
export function useApplyRun() {
  const qc = useQueryClient();
  return useCallback(
    (run: RunState) => {
      qc.setQueryData<SyncStatus>(getSyncStatusQueryKey(), (old) => {
        if (!old) return old;
        // ignore an older snapshot of the same run arriving late
        if (old.run && old.run.id === run.id && old.run.state !== "running" && run.state === "running") return old;
        return { ...old, run };
      });
    },
    [qc],
  );
}

/**
 * The sync status, kept live: `run` from the /sync socket, the rest polled
 * (faster while a pairing code is open, so the new device shows up). When a
 * run ends, everything it may have changed is fetched again.
 */
export function useSyncLive() {
  const qc = useQueryClient();
  const applyRun = useApplyRun();
  const status = useSyncStatus({
    query: {
      refetchInterval: (q) => (q.state.data?.pairCode ? 3000 : 15_000),
    },
  });

  useSocketEvent("/sync", "run", applyRun);

  const run = status.data?.run ?? null;
  const last = useRef<{ id: string; running: boolean } | null>(null);
  useEffect(() => {
    const prev = last.current;
    last.current = run ? { id: run.id, running: run.state === "running" } : null;
    if (prev && run && prev.id === run.id && prev.running && run.state !== "running") {
      // peers' last sync, what is here now, the other devices' supplies
      void qc.invalidateQueries({ queryKey: getSyncStatusQueryKey() });
      void qc.invalidateQueries({ queryKey: getSyncLocalQueryKey() });
      void qc.invalidateQueries({ queryKey: getSuppliesPeersQueryKey() });
    }
  }, [run, qc]);

  return status;
}
