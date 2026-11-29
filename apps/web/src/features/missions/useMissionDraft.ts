import {
  getMissionsGetQueryKey,
  getMissionsListQueryKey,
  missionsGet,
  missionsUpdate,
  type Mission,
  type UpdateMissionRequest,
} from "@outpost/api-client";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useSocketEvent } from "../../app/realtime";
import { FIELDS, pick, snapshot, type Draft, type Field } from "./lib";

const SAVE_DELAY_MS = 800;
/** fetch keepalive bodies are limited to 64 KB */
const KEEPALIVE_MAX = 60_000;

export type SaveState =
  | { kind: "saved"; at: number | null }
  | { kind: "saving" }
  | { kind: "error"; message: string }
  /** changed elsewhere while there are unsaved edits here: autosave waits */
  | { kind: "held" };

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const same = (a: Record<Field, string>, b: Record<Field, string>) => FIELDS.every((f) => a[f] === b[f]);

/**
 * The open mission as a local draft with autosave, like a note: about
 * 800 ms after the last change only the fields that changed are sent (a
 * list as a whole). A change made elsewhere is loaded when nothing is
 * unsaved here, otherwise it waits for the user's choice (Reload / Keep
 * mine). Saves when the page is hidden and when the mission is closed.
 */
export function useMissionDraft(mission: Mission) {
  const qc = useQueryClient();
  const id = mission.id;
  const key = getMissionsGetQueryKey(id);

  const [draft, setDraft] = useState<Draft>(() => pick(mission));
  const [status, setStatus] = useState<SaveState>({ kind: "saved", at: null });
  const [remote, setRemote] = useState<Mission | null>(null);
  /** bumped when core's copy replaces the draft: the briefing editor reloads */
  const [version, setVersion] = useState(0);

  const current = useRef(draft);
  /** what core has from this editor, per field */
  const base = useRef(snapshot(draft));
  /** core's copy as last seen (to tell a real change elsewhere from an echo) */
  const server = useRef({ snap: snapshot(pick(mission)), updatedAt: mission.updatedAt });
  const timer = useRef<number | undefined>(undefined);
  const inflight = useRef(false);
  const again = useRef(false);
  const checkLater = useRef(false);
  const held = useRef<Mission | null>(null);
  const savedAt = useRef<number | null>(null);
  const alive = useRef(true);

  /** what changed since the last save, or null */
  const changes = (): UpdateMissionRequest | null => {
    const now = snapshot(current.current);
    const p: Record<string, unknown> = {};
    for (const f of FIELDS) if (now[f] !== base.current[f]) p[f] = current.current[f];
    return Object.keys(p).length ? (p as UpdateMissionRequest) : null;
  };

  const save = async (keepalive = false) => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (held.current) return;
    if (inflight.current) {
      again.current = true;
      return;
    }
    const p = changes();
    if (!p) {
      if (alive.current) setStatus((s) => (s.kind === "saving" ? { kind: "saved", at: savedAt.current } : s));
      return;
    }
    inflight.current = true;
    if (alive.current) setStatus({ kind: "saving" });
    let ok = false;
    try {
      const body = JSON.stringify(p);
      const res = await missionsUpdate(id, p, keepalive && body.length < KEEPALIVE_MAX ? { keepalive: true } : undefined);
      for (const [f, v] of Object.entries(p)) base.current[f as Field] = JSON.stringify(v);
      server.current = { snap: snapshot(pick(res)), updatedAt: res.updatedAt };
      qc.setQueryData(key, res);
      void qc.invalidateQueries({ queryKey: getMissionsListQueryKey() });
      savedAt.current = Date.now();
      ok = true;
      if (alive.current) setStatus({ kind: "saved", at: savedAt.current });
    } catch (e) {
      if (alive.current) setStatus({ kind: "error", message: message(e) });
    } finally {
      inflight.current = false;
    }
    if (checkLater.current) {
      checkLater.current = false;
      void checkRemote();
    }
    if (ok && again.current) {
      again.current = false;
      void save();
    }
  };

  const schedule = () => {
    if (held.current) return;
    window.clearTimeout(timer.current);
    if (alive.current) setStatus({ kind: "saving" });
    timer.current = window.setTimeout(() => void saveRef.current(), SAVE_DELAY_MS);
  };

  /** Changes fields of the draft (a function gets the latest draft) and schedules a save. */
  const change = (patch: Partial<Draft> | ((d: Draft) => Partial<Draft>)) => {
    const p = typeof patch === "function" ? patch(current.current) : patch;
    current.current = { ...current.current, ...p };
    setDraft(current.current);
    scheduleRef.current();
  };

  /**
   * The briefing editor normalises the stored document when it starts; take
   * its version as the saved one when the briefing has no unsaved edits, so
   * opening a mission doesn't save it.
   */
  const settleBriefing = (doc: Record<string, unknown>) => {
    if (JSON.stringify(current.current.briefing) !== base.current.briefing) return;
    current.current = { ...current.current, briefing: doc };
    base.current.briefing = JSON.stringify(doc);
    setDraft(current.current);
  };

  /** core's copy, as given, into the draft (drops unsaved edits here) */
  const apply = (m: Mission) => {
    current.current = pick(m);
    base.current = snapshot(current.current);
    server.current = { snap: snapshot(current.current), updatedAt: m.updatedAt };
    held.current = null;
    setDraft(current.current);
    setRemote(null);
    setStatus({ kind: "saved", at: savedAt.current });
    setVersion((v) => v + 1);
    qc.setQueryData(key, m);
  };

  /** the mission changed on core: an echo of a save here or a real change elsewhere */
  const checkRemote = async () => {
    if (inflight.current) {
      checkLater.current = true;
      return;
    }
    let fresh: Mission;
    try {
      fresh = await missionsGet(id);
    } catch {
      return; // deleted (the screen closes it) or unreachable (the next change tries again)
    }
    if (!alive.current) return;
    if (inflight.current) {
      checkLater.current = true;
      return;
    }
    if (fresh.updatedAt < server.current.updatedAt) return;
    qc.setQueryData(key, fresh);
    const snap = snapshot(pick(fresh));
    if (same(snap, server.current.snap)) {
      server.current.updatedAt = fresh.updatedAt;
      return;
    }
    if (changes() || timer.current !== undefined) {
      window.clearTimeout(timer.current);
      timer.current = undefined;
      held.current = fresh;
      setRemote(fresh);
      setStatus({ kind: "held" });
      return;
    }
    apply(fresh);
  };

  /** keep the edits here and save them over the other version */
  const keepMine = () => {
    const other = held.current;
    if (other) server.current = { snap: snapshot(pick(other)), updatedAt: other.updatedAt };
    held.current = null;
    setRemote(null);
    // send everything again: the other version may differ anywhere
    for (const f of FIELDS) base.current[f] = "\u0000";
    void save();
  };

  const saveRef = useRef(save);
  saveRef.current = save;
  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;

  useSocketEvent("/missions", "changed", (d) => {
    if (d.changed.includes(id)) void checkRemote();
  });

  // best effort: save when the page is hidden or closed, and when leaving the mission
  useEffect(() => {
    const onVisibility = () => document.visibilityState === "hidden" && void saveRef.current(true);
    const onPageHide = () => void saveRef.current(true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      window.clearTimeout(timer.current);
      timer.current = undefined;
      if (held.current) return;
      if (inflight.current) {
        again.current = true; // the running save sends the rest when it is done
        return;
      }
      void saveRef.current();
    };
  }, []);

  return {
    draft,
    change,
    status,
    remote,
    version,
    settleBriefing,
    reload: () => remote && apply(remote),
    keepMine,
    retry: () => void save(),
    /** saves now (e.g. before duplicating or printing) */
    flush: () => saveRef.current(),
  };
}

export type MissionDraft = ReturnType<typeof useMissionDraft>;
