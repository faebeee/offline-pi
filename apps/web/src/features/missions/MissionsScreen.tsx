import {
  getMissionsGetQueryKey,
  getMissionsListQueryKey,
  missionsCreate,
  missionsRemove,
  useMissionsList,
  type Mission,
  type MissionSummary,
} from "@outpost/api-client";
import { toast } from "@outpost/ui/outpost.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSocketEvent } from "../../app/realtime";
import { Screen } from "../../app/Screen";
import { Banner, Icon } from "../../ui/outpost";
import { ModuleGate } from "../modules/ModuleGate";
import { isRunning, useModule } from "../modules/useModules";
import { STATUS_INFO, STATUSES, titleOf } from "./lib";
import { MissionEditor } from "./MissionEditor";
import { MissionList } from "./MissionList";
import "./markers.css";
import "./missions.css";

/** Missions: plans for a trip, supply run, search or evacuation. */
export function MissionsScreen({ id }: { id: string | null }) {
  const running = isRunning(useModule("missions"));
  const list = useMissionsList({ query: { enabled: running } });
  const missions = list.data;
  const context = missions ? contextLine(missions) : undefined;

  return (
    <Screen module="missions" title="Missions" context={running ? context : undefined}>
      <ModuleGate id="missions">
        <Missions id={id} missions={missions} loaded={list.isSuccess} error={list.error?.message ?? null} />
      </ModuleGate>
    </Screen>
  );
}

/** "2 active · 1 ready · 3 planning · 4 done" (only statuses that have missions). */
function contextLine(missions: MissionSummary[]): string {
  if (!missions.length) return "No missions";
  return STATUSES.map((s) => [s, missions.filter((m) => m.status === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => `${n} ${STATUS_INFO[s].label.toLowerCase()}`)
    .join(" · ");
}

function Missions({
  id,
  missions: maybeMissions,
  loaded,
  error,
}: {
  id: string | null;
  missions: MissionSummary[] | undefined;
  loaded: boolean;
  error: string | null;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const missions = useMemo(() => maybeMissions ?? [], [maybeMissions]);
  const [query, setQuery] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** missions deleted here: their "deleted" event is no news */
  const ownDeletes = useRef(new Set<string>());

  const open = (next: string | null) => {
    setFresh(null);
    void navigate({ to: "/missions", search: next ? { id: next } : {} });
  };

  const { connected } = useSocketEvent("/missions", "changed", (d) => {
    void qc.invalidateQueries({ queryKey: getMissionsListQueryKey() });
    for (const gone of d.deleted) {
      if (gone !== id) qc.removeQueries({ queryKey: getMissionsGetQueryKey(gone) });
    }
    if (id && d.deleted.includes(id) && !ownDeletes.current.has(id)) {
      setNotice("The mission you had open was deleted on another device or by someone else.");
      open(null);
    }
  });
  // events missed while disconnected: reload the list once back
  useEffect(() => {
    if (connected) void qc.invalidateQueries({ queryKey: getMissionsListQueryKey() });
  }, [connected, qc]);

  const show = (m: Mission, focusTitle: boolean) => {
    qc.setQueryData(getMissionsGetQueryKey(m.id), m);
    void qc.invalidateQueries({ queryKey: getMissionsListQueryKey() });
    setQuery("");
    setNotice(null);
    void navigate({ to: "/missions", search: { id: m.id } });
    setFresh(focusTitle ? m.id : null);
  };

  const create = useMutation({
    mutationFn: () => missionsCreate({ title: "" }),
    onSuccess: (m) => show(m, true),
  });

  const remove = async (m: Mission) => {
    ownDeletes.current.add(m.id);
    await missionsRemove(m.id);
    toast(`“${titleOf(m)}” deleted.`);
    void qc.invalidateQueries({ queryKey: getMissionsListQueryKey() });
    if (id === m.id) open(null);
    setTimeout(() => qc.removeQueries({ queryKey: getMissionsGetQueryKey(m.id) }), 0);
  };

  const q = query.trim().toLowerCase();
  const visible = useMemo(
    () => (q ? missions.filter((m) => `${m.title} ${m.objective}`.toLowerCase().includes(q)) : missions),
    [missions, q],
  );

  const banners = (
    <>
      {notice && (
        <Banner
          tone="info"
          title="Mission deleted elsewhere"
          action={
            <button type="button" className="btn btn-icon btn-ghost" aria-label="Dismiss" onClick={() => setNotice(null)}>
              <Icon name="close" />
            </button>
          }
        >
          {notice}
        </Banner>
      )}
      {error && (
        <Banner tone="crit" title="Could not load the missions">
          {error}
        </Banner>
      )}
      {create.error && (
        <Banner tone="crit" title="Mission not created">
          {create.error.message}
        </Banner>
      )}
    </>
  );

  if (loaded && missions.length === 0 && !id) {
    return (
      <div className="missions-wrap vstack">
        {banners}
        <div className="empty">
          <Icon name="waypoint" />
          <p className="empty-title">No missions yet</p>
          <p>
            Plan a trip, a supply run, a search or an evacuation: objective, briefing, waypoints on the map, timetable, team,
            checklist, comms and risks, in one place. Print the briefing for the team.
          </p>
          <button type="button" className="btn btn-primary" disabled={create.isPending} onClick={() => create.mutate()}>
            <Icon name="plus" />
            New mission
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="missions-wrap vstack">
      {banners}
      <div className={`missions${id ? " has-open" : ""}`}>
        <section className="missions-side" aria-label="All missions">
          <button type="button" className="btn btn-primary btn-block" disabled={create.isPending} onClick={() => create.mutate()}>
            <Icon name="plus" />
            New mission
          </button>
          <label className="search">
            <Icon name="search" />
            <span className="sr-only">Filter missions</span>
            <input
              className="input"
              type="search"
              placeholder="Filter by title or objective"
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {q && visible.length === 0 && <p className="help">No mission matches “{query.trim()}”.</p>}
          {!loaded && !error && <p className="label">Loading</p>}
          <MissionList missions={visible} selected={id} filtering={!!q} onOpen={open} />
        </section>

        <section className="missions-main" aria-label="Open mission">
          {id ? (
            <MissionEditor
              key={id}
              id={id}
              fresh={fresh === id}
              onBack={() => open(null)}
              onDuplicated={(copy) => show(copy, false)}
              onDelete={remove}
            />
          ) : (
            <div className="empty">
              <Icon name="waypoint" />
              <p className="empty-title">No mission open</p>
              <p>Pick a mission on the left, or start a new one.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
