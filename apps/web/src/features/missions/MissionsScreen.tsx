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
import { getLocale, translate, useT } from "../../app/i18n";
import { moduleMessages } from "../modules/messages";
import { missionsMessages } from "./messages";

/** Missions: plans for a trip, supply run, search or evacuation. */
export function MissionsScreen({ id }: { id: string | null }) {
  const running = isRunning(useModule("missions"));
  const list = useMissionsList({ query: { enabled: running } });
  const missions = list.data;
  const tm = useT(moduleMessages);
  useT(missionsMessages); // re-render on a language change (contextLine)
  const context = missions ? contextLine(missions) : undefined;

  return (
    <Screen module="missions" title={tm("label.missions")} context={running ? context : undefined}>
      <ModuleGate id="missions">
        <Missions id={id} missions={missions} loaded={list.isSuccess} error={list.error?.message ?? null} />
      </ModuleGate>
    </Screen>
  );
}

/** "2 active · 1 ready · 3 planning · 4 done" (only statuses that have missions). */
function contextLine(missions: MissionSummary[]): string {
  const t = translate(missionsMessages);
  if (!missions.length) return t("noMissions");
  // German keeps the capital (nouns, "In Planung"); the others read as lower case
  const word = (label: string) => (getLocale() === "de" ? label : label.toLowerCase());
  return STATUSES.map((s) => [s, missions.filter((m) => m.status === s).length] as const)
    .filter(([, n]) => n > 0)
    .map(([s, n]) => t("countStatus", { count: n, status: word(STATUS_INFO[s].label) }))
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
  const t = useT(missionsMessages);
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
      setNotice(t("deletedElsewhere"));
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
    toast(t("deletedToast", { title: titleOf(m) }));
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
          title={t("deletedElsewhereTitle")}
          action={
            <button type="button" className="btn btn-icon btn-ghost" aria-label={t("dismiss")} onClick={() => setNotice(null)}>
              <Icon name="close" />
            </button>
          }
        >
          {notice}
        </Banner>
      )}
      {error && (
        <Banner tone="crit" title={t("cantLoad")}>
          {error}
        </Banner>
      )}
      {create.error && (
        <Banner tone="crit" title={t("notCreated")}>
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
          <p className="empty-title">{t("noMissionsYet")}</p>
          <p>{t("intro")}</p>
          <button type="button" className="btn btn-primary" disabled={create.isPending} onClick={() => create.mutate()}>
            <Icon name="plus" />
            {t("newMission")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="missions-wrap vstack">
      {banners}
      <div className={`missions${id ? " has-open" : ""}`}>
        <section className="missions-side" aria-label={t("allMissions")}>
          <button type="button" className="btn btn-primary btn-block" disabled={create.isPending} onClick={() => create.mutate()}>
            <Icon name="plus" />
            {t("newMission")}
          </button>
          <label className="search">
            <Icon name="search" />
            <span className="sr-only">{t("filter")}</span>
            <input
              className="input"
              type="search"
              placeholder={t("filterPlaceholder")}
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {q && visible.length === 0 && <p className="help">{t("noMatch", { q: query.trim() })}</p>}
          {!loaded && !error && <p className="label">{t("loading")}</p>}
          <MissionList missions={visible} selected={id} filtering={!!q} onOpen={open} />
        </section>

        <section className="missions-main" aria-label={t("openMission")}>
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
              <p className="empty-title">{t("noneOpen")}</p>
              <p>{t("pick")}</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
