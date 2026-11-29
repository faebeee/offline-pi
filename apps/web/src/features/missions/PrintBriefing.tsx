import { useNotesList, type Mission } from "@outpost/api-client";
import { coords, utcDateTime } from "@outpost/ui/outpost.js";
import { generateHTML, type JSONContent } from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { EXTENSIONS } from "../notes/Toolbar";
import { titleOf as noteTitle } from "../notes/tree";
import { fmtRange, fmtTime, GROUP_LABEL, GROUPS, KIND_INFO, LEVEL_INFO, STATUS_INFO, titleOf, type Draft } from "./lib";
import { MAX_CLOSEUPS, renderMapShots, shotsKey, type MapShots } from "./mapShots";
import type { MapState } from "./Waypoints";

const PRINTING = "mission-printing";

/**
 * Printing a mission: while the browser prints, the briefing sheet is in
 * the page and everything else is hidden (@media print in missions.css).
 * Works for the Print button and for the browser's own print command.
 */
export type PrintInput = { map: MapState; draft: Draft };

/** What the map images step shows on the button: null when idle. */
export type Preparing = { done: number; total: number } | null;

export function usePrint(flush: () => Promise<void>, input: () => PrintInput) {
  const [active, setActive] = useState(false);
  const [preparing, setPreparing] = useState<Preparing>(null);
  const [shots, setShots] = useState<MapShots | null>(null);
  const [shotsError, setShotsError] = useState<string | null>(null);
  const shotsRef = useRef<MapShots | null>(null);
  useEffect(() => {
    const before = () => {
      flushSync(() => setActive(true));
      document.body.classList.add(PRINTING);
    };
    const after = () => {
      document.body.classList.remove(PRINTING);
      setActive(false);
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
      document.body.classList.remove(PRINTING);
    };
  }, []);
  /** The map images for what is planned now: made once, reused while the waypoints don't change. */
  const prepare = async (): Promise<{ shots: MapShots | null; shotsError: string | null }> => {
    const { map, draft } = input();
    if (map.state !== "ready" || !draft.waypointList.length) {
      const err = map.state === "none" && draft.waypointList.length ? `${map.title}: ${map.body}` : null;
      setShotsError(err);
      return { shots: null, shotsError: err };
    }
    const key = shotsKey(draft.waypointList, draft.route, map.regions);
    if (shotsRef.current?.key === key) return { shots: shotsRef.current, shotsError: null };
    setShotsError(null);
    try {
      const fresh = await renderMapShots(draft.waypointList, draft.route, map.regions, (done, total) => setPreparing({ done, total }));
      shotsRef.current = fresh;
      setShots(fresh);
      return { shots: fresh, shotsError: null };
    } catch (err) {
      const message = (err as Error).message || "The map images could not be made.";
      shotsRef.current = null;
      setShots(null);
      setShotsError(message);
      return { shots: null, shotsError: message };
    } finally {
      setPreparing(null);
    }
  };

  return {
    active,
    preparing,
    /** the map images of the last Print press (the browser's own print command reuses them) */
    shots,
    shotsError,
    /** makes (or reuses) the map images for the current waypoints */
    prepare,
    start: async () => {
      if (preparing) return;
      void flush();
      await prepare();
      flushSync(() => setActive(true));
      document.body.classList.add(PRINTING);
      window.print();
    },
  };
}

type SheetProps = { mission: Mission; draft: Draft; shots: MapShots | null; shotsError: string | null };

/** The linked notes' titles (null: not here any more), for the sheet. */
export function useLinkedNoteTitles(draft: Draft): (string | null)[] {
  const notes = useNotesList({ query: { staleTime: 60_000 } });
  return draft.noteIds.map((nid) => {
    const n = notes.data?.find((x) => x.id === nid);
    return n ? noteTitle(n) : null;
  });
}

/** While printing: the sheet in the page (everything else hidden by @media print). */
export function PrintBriefing(props: SheetProps) {
  const noteTitles = useLinkedNoteTitles(props.draft);
  return createPortal(<BriefingSheet {...props} noteTitles={noteTitles} />, document.body);
}

/**
 * The briefing laid out for paper (A4), in the light theme's tokens: plain markup from props (no hooks with data),
 * so it can also be rendered to a standalone HTML file (exportBriefing.ts).
 */
export function BriefingSheet({ mission, draft, shots, shotsError, noteTitles }: SheetProps & { noteTitles: (string | null)[] }) {
  // HTML serialised by Tiptap from the stored document with the editor's own
  // schema (text escaped, links http(s)/mailto only, checked by core too)
  const briefing = (() => {
    try {
      return generateHTML(draft.briefing as JSONContent, EXTENSIONS);
    } catch {
      return "";
    }
  })();
  const hasBriefing = briefing.replace(/<[^>]*>/g, "").trim().length > 0;
  const waypoint = (wid: string | null) => draft.waypointList.find((w) => w.id === wid)?.name ?? "";
  const member = (mid: string | null) => draft.team.find((t) => t.id === mid)?.name ?? "";
  return (
    <div className="mission-print t-light">
      <header className="print-head">
        <p className="label">Mission briefing · {STATUS_INFO[draft.status].label}</p>
        <h1 className="print-title">{titleOf(draft)}</h1>
        <dl className="kv">
          {fmtRange(draft.start, draft.end) && (
            <>
              <dt>When</dt>
              <dd>{fmtRange(draft.start, draft.end)} (local time)</dd>
            </>
          )}
          {draft.area && (
            <>
              <dt>Area</dt>
              <dd>{draft.area}</dd>
            </>
          )}
          {mission.origin && (
            <>
              <dt>From</dt>
              <dd>{mission.origin.name}</dd>
            </>
          )}
          <dt>Printed</dt>
          <dd>{utcDateTime(Date.now())}</dd>
        </dl>
      </header>

      {draft.objective && (
        <section className="print-section">
          <h2 className="print-h2">Objective</h2>
          <p className="print-pre">{draft.objective}</p>
        </section>
      )}

      {hasBriefing && (
        <section className="print-section">
          <h2 className="print-h2">Briefing</h2>
          <div className="doc notes-doc" dangerouslySetInnerHTML={{ __html: briefing }} />
        </section>
      )}

      {noteTitles.length > 0 && (
        <section className="print-section">
          <h2 className="print-h2">Linked notes</h2>
          <ul>
            {noteTitles.map((t, i) => (
              <li key={draft.noteIds[i]}>{t ?? "A note that is not here any more"}</li>
            ))}
          </ul>
        </section>
      )}

      {draft.waypointList.length > 0 && (
        <section className="print-section">
          <h2 className="print-h2">Waypoints{draft.route ? " (route in this order)" : ""}</h2>
          {shots?.overview && (
            <figure className="print-map print-map-overview">
              <img src={shots.overview} alt="Map of every waypoint" />
              <figcaption className="print-caption">Numbers as in the list below{draft.route ? "; the line is the route" : ""}.</figcaption>
            </figure>
          )}
          {shotsError && <p className="print-note">No map images: {shotsError}</p>}
          <table className="table">
            <thead>
              <tr>
                <th className="num">#</th>
                <th>Name</th>
                <th>Kind</th>
                <th>Position</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {draft.waypointList.map((w, i) => (
                <tr key={w.id}>
                  <td className="num">{i + 1}</td>
                  <td>{w.name}</td>
                  <td>{KIND_INFO[w.kind].label}</td>
                  <td className="data">{coords(w.lat, w.lon)}</td>
                  <td>{w.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {shots && Object.keys(shots.points).length > 0 && (
            <div className="print-maps">
              {draft.waypointList.map((w, i) =>
                shots.points[w.id] ? (
                  <figure key={w.id} className="print-map">
                    <img src={shots.points[w.id]} alt={`Map around ${w.name}`} />
                    <figcaption className="print-caption">
                      <strong>
                        {i + 1}. {w.name}
                      </strong>{" "}
                      · {KIND_INFO[w.kind].label} · <span className="data">{coords(w.lat, w.lon)}</span>
                      {w.note && <span className="print-caption-note">{w.note}</span>}
                    </figcaption>
                  </figure>
                ) : null,
              )}
            </div>
          )}
          {shots && shots.outside.length > 0 && (
            <p className="print-note">
              Outside the downloaded maps, no image:{" "}
              {shots.outside.map((id) => draft.waypointList.find((w) => w.id === id)?.name).filter(Boolean).join(", ")}.
            </p>
          )}
          {shots && draft.waypointList.length - shots.outside.length > MAX_CLOSEUPS && (
            <p className="print-note">Close-ups for the first {MAX_CLOSEUPS} waypoints only.</p>
          )}
          {shots?.overview && <p className="print-note">Map data © OpenStreetMap contributors, Protomaps.</p>}
        </section>
      )}

      {draft.timetable.length > 0 && (
        <section className="print-section">
          <h2 className="print-h2">Timetable</h2>
          <table className="table">
            <thead>
              <tr>
                <th aria-label="Done" />
                <th>Time</th>
                <th>What</th>
                <th>Where</th>
                <th>Who</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {draft.timetable.map((e) => (
                <tr key={e.id}>
                  <td>
                    <Box on={e.done} />
                  </td>
                  <td className="data">{fmtTime(e.at)}</td>
                  <td>{e.title}</td>
                  <td>{waypoint(e.waypointId)}</td>
                  <td>{member(e.assigneeId)}</td>
                  <td>{e.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {draft.team.length > 0 && (
        <section className="print-section">
          <h2 className="print-h2">Team</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Callsign</th>
                <th>Contact</th>
              </tr>
            </thead>
            <tbody>
              {draft.team.map((t) => (
                <tr key={t.id}>
                  <td>{t.name}</td>
                  <td>{t.role}</td>
                  <td className="data print-upper">{t.callsign}</td>
                  <td>{t.contact}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {draft.checklist.length > 0 && (
        <section className="print-section">
          <h2 className="print-h2">Checklist</h2>
          {GROUPS.map((g) => {
            const items = draft.checklist.filter((c) => c.group === g);
            if (!items.length) return null;
            return (
              <div key={g} className="print-group">
                <h3 className="print-h3">{GROUP_LABEL[g]}</h3>
                <ul className="print-checks">
                  {items.map((c) => (
                    <li key={c.id}>
                      <Box on={c.done} />
                      <span>{c.text}</span>
                      {c.quantity && <span className="data">× {c.quantity}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </section>
      )}

      {draft.comms.length > 0 && (
        <section className="print-section">
          <h2 className="print-h2">Comms</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Channel</th>
                <th>Frequency / number</th>
                <th>Note</th>
              </tr>
            </thead>
            <tbody>
              {draft.comms.map((c) => (
                <tr key={c.id}>
                  <td>{c.label}</td>
                  <td className="data">{c.value}</td>
                  <td>{c.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {draft.risks.length > 0 && (
        <section className="print-section">
          <h2 className="print-h2">Risks</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Risk</th>
                <th>Level</th>
                <th>Mitigation</th>
              </tr>
            </thead>
            <tbody>
              {draft.risks.map((r) => (
                <tr key={r.id}>
                  <td>{r.title}</td>
                  <td className="print-upper">{LEVEL_INFO[r.level].label}</td>
                  <td className="print-pre">{r.mitigation}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

/** A box to tick on paper (filled when already done). */
function Box({ on }: { on: boolean }) {
  return (
    <span className={`print-box${on ? " is-on" : ""}`} role="img" aria-label={on ? "Done" : "Open"}>
      {on ? "✓" : ""}
    </span>
  );
}
