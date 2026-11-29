import { ApiError, useMissionsGet, type Mission } from "@outpost/api-client";
import { utcTime } from "@outpost/ui/outpost.js";
import { useEffect, useId, useRef, useState } from "react";
import { Banner, Icon } from "../../ui/outpost";
import { Briefing } from "./Briefing";
import { Checklist, Comms, Risks, Team } from "./Lists";
import { loadTab, saveTab, titleOf, UNTITLED } from "./lib";
import { Overview } from "./Overview";
import { PrintBriefing, useLinkedNoteTitles, usePrint } from "./PrintBriefing";
import { useMapState } from "./Waypoints";
import { Timetable } from "./Timetable";
import { useMissionDraft, type SaveState } from "./useMissionDraft";
import { Waypoints } from "./Waypoints";

const TABS = ["overview", "briefing", "map", "timetable", "team", "checklist", "comms", "risks"] as const;
type Tab = (typeof TABS)[number];

/** The open mission: loads it, then hands it to the editor. */
export function MissionEditor({
  id,
  fresh,
  onBack,
  onDuplicated,
  onDelete,
}: {
  id: string;
  /** just created: focus the title */
  fresh: boolean;
  onBack: () => void;
  onDuplicated: (copy: Mission) => void;
  onDelete: (mission: Mission) => Promise<void>;
}) {
  const q = useMissionsGet(id, { query: { refetchOnWindowFocus: false } });

  if (q.error && !q.data) {
    const gone = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div className="mission vstack">
        <BackButton onBack={onBack} />
        {gone ? (
          <Banner tone="info" title="This mission is not here any more">
            It was deleted, or the link is wrong. Pick another mission.
          </Banner>
        ) : (
          <Banner
            tone="crit"
            title="Could not load the mission"
            action={
              <button type="button" className="btn btn-sm" onClick={() => void q.refetch()}>
                Retry
              </button>
            }
          >
            {q.error.message}
          </Banner>
        )}
      </div>
    );
  }
  if (!q.data) {
    return (
      <div className="mission vstack">
        <BackButton onBack={onBack} />
        <p className="label">Loading</p>
      </div>
    );
  }
  return <MissionBody key={id} mission={q.data} fresh={fresh} onBack={onBack} onDuplicated={onDuplicated} onDelete={onDelete} />;
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="btn btn-ghost mission-back" onClick={onBack}>
      <Icon name="back" />
      All missions
    </button>
  );
}

const TAB_LABEL: Record<Tab, string> = {
  overview: "Overview",
  briefing: "Briefing",
  map: "Map",
  timetable: "Timetable",
  team: "Team",
  checklist: "Checklist",
  comms: "Comms",
  risks: "Risks",
};

function MissionBody({
  mission,
  fresh,
  onBack,
  onDuplicated,
  onDelete,
}: {
  /** the latest copy (meta: canDelete, origin, times); the draft is read from it once */
  mission: Mission;
  fresh: boolean;
  onBack: () => void;
  onDuplicated: (copy: Mission) => void;
  onDelete: (mission: Mission) => Promise<void>;
}) {
  const m = useMissionDraft(mission);
  const { draft } = m;
  const headId = useId();
  const [tab, setTab] = useState<Tab>(() => (fresh ? "overview" : loadTab(TABS, "overview")));
  const mapState = useMapState();
  const printInput = useRef({ map: mapState, draft });
  printInput.current = { map: mapState, draft };
  const print = usePrint(m.flush, () => printInput.current);
  const noteTitles = useLinkedNoteTitles(draft);
  /** the same sheet as the printout, as one HTML file in Files */
  const saveToFiles = async (): Promise<string> => {
    await m.flush();
    const { shots, shotsError } = await print.prepare();
    // loaded on demand: it brings react-dom/server along
    const { briefingHtml, saveBriefingToFiles } = await import("./exportBriefing");
    const html = briefingHtml({ mission, draft: printInput.current.draft, shots, shotsError, noteTitles });
    return saveBriefingToFiles(html, titleOf(printInput.current.draft));
  };
  const titleInput = useRef<HTMLInputElement>(null);
  const tabRefs = useRef(new Map<Tab, HTMLButtonElement>());

  useEffect(() => {
    if (fresh) titleInput.current?.focus();
  }, [fresh]);

  // the chosen tab in view (the tabs scroll sideways on phones)
  useEffect(() => {
    tabRefs.current.get(tab)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [tab]);

  const pickTab = (t: Tab, focus = false) => {
    setTab(t);
    saveTab(t);
    if (focus) tabRefs.current.get(t)?.focus();
  };

  const counts: Partial<Record<Tab, number>> = {
    map: draft.waypointList.length,
    timetable: draft.timetable.length,
    team: draft.team.length,
    checklist: draft.checklist.length,
    comms: draft.comms.length,
    risks: draft.risks.length,
  };

  return (
    <article className="mission" aria-labelledby={headId}>
      <div className="mission-head">
        <BackButton onBack={onBack} />
        <SaveStatus status={m.status} updatedAt={mission.updatedAt} onRetry={m.retry} />
      </div>

      {m.remote && (
        <Banner
          tone="cau"
          title="Changed elsewhere"
          action={
            <span className="mission-banner-actions">
              <button type="button" className="btn btn-sm" onClick={m.reload}>
                Reload
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={m.keepMine}>
                Keep mine
              </button>
            </span>
          }
        >
          Someone changed this mission while you were editing it. Reload shows their version and drops your unsaved edits;
          Keep mine saves yours over it.
        </Banner>
      )}

      <h2 className="sr-only" id={headId}>
        {titleOf(draft)}
      </h2>
      <input
        ref={titleInput}
        className="input mission-title-input"
        aria-label="Title"
        placeholder={UNTITLED}
        maxLength={120}
        autoComplete="off"
        value={draft.title === UNTITLED ? "" : draft.title}
        onChange={(e) => m.change({ title: e.target.value })}
      />

      <div className="tabs mission-tabs" role="tablist" aria-label="Sections">
        {TABS.map((t, i) => (
          <button
            key={t}
            ref={(el) => {
              if (el) tabRefs.current.set(t, el);
              else tabRefs.current.delete(t);
            }}
            type="button"
            role="tab"
            className="tab"
            id={`${headId}-tab-${t}`}
            aria-selected={tab === t}
            aria-controls={`${headId}-panel`}
            tabIndex={tab === t ? 0 : -1}
            onClick={() => pickTab(t)}
            onKeyDown={(e) => {
              const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (e.key === "Home" || e.key === "End" || step) {
                e.preventDefault();
                const next = e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : (i + step + TABS.length) % TABS.length;
                pickTab(TABS[next] ?? "overview", true);
              }
            }}
          >
            {TAB_LABEL[t]}
            {counts[t] ? <span className="mission-tab-count"> {counts[t]}</span> : null}
          </button>
        ))}
      </div>

      <div className="mission-panel" role="tabpanel" id={`${headId}-panel`} aria-labelledby={`${headId}-tab-${tab}`}>
        {tab === "overview" && (
          <Overview m={m} mission={mission} onDuplicated={onDuplicated} onDelete={onDelete} onPrint={() => void print.start()} preparing={print.preparing} onSaveToFiles={saveToFiles} />
        )}
        {tab === "briefing" && <Briefing m={m} />}
        {tab === "map" && <Waypoints m={m} />}
        {tab === "timetable" && <Timetable m={m} />}
        {tab === "team" && <Team m={m} />}
        {tab === "checklist" && <Checklist m={m} />}
        {tab === "comms" && <Comms m={m} />}
        {tab === "risks" && <Risks m={m} />}
      </div>

      {print.active && <PrintBriefing mission={mission} draft={draft} shots={print.shots} shotsError={print.shotsError} />}
    </article>
  );
}

/** "Saving", "Saved 14:32Z", "Not saved: <error>" with Retry. */
function SaveStatus({ status, updatedAt, onRetry }: { status: SaveState; updatedAt: number; onRetry: () => void }) {
  let led = "led-ok";
  let text: string;
  switch (status.kind) {
    case "saving":
      led = "led-cau";
      text = "Saving";
      break;
    case "saved":
      text = `Saved ${utcTime(status.at ?? updatedAt * 1000)}`;
      break;
    case "error":
      led = "led-crit";
      text = `Not saved: ${status.message}`;
      break;
    case "held":
      led = "led-cau";
      text = "Not saved: changed elsewhere";
      break;
  }
  return (
    <div className="mission-status">
      <span className="status" role="status">
        <span className={`led ${led}`} aria-hidden="true" />
        {text}
      </span>
      {status.kind === "error" && (
        <button type="button" className="btn btn-sm" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}
