import type { MissionSummary } from "@outpost/api-client";
import { useState } from "react";
import { Icon } from "../../ui/outpost";
import { countsLine, fmtRange, groupByStatus, STATUS_INFO, titleOf, type MissionStatus } from "./lib";
import { useT } from "../../app/i18n";
import { missionsMessages } from "./messages";

/** done and cancelled start folded */
const FOLDED: MissionStatus[] = ["done", "cancelled"];

/** Missions grouped by status (active first); done and cancelled folded until opened. */
export function MissionList({
  missions,
  selected,
  filtering,
  onOpen,
}: {
  missions: MissionSummary[];
  selected: string | null;
  /** a filter is on: every group with a match is shown open */
  filtering: boolean;
  onOpen: (id: string) => void;
}) {
  useT(missionsMessages); // labels from lib follow the language
  const [open, setOpen] = useState<Set<MissionStatus>>(new Set());
  const groups = groupByStatus(missions).filter((g) => g.items.length);

  return (
    <div className="mission-groups">
      {groups.map(({ status, items }) => {
        const foldable = FOLDED.includes(status);
        const shown = !foldable || filtering || open.has(status) || items.some((m) => m.id === selected);
        const head = (
          <>
            <StatusBadge status={status} />
            <span className="label">{items.length}</span>
          </>
        );
        return (
          <section key={status} className="mission-group" aria-label={STATUS_INFO[status].label}>
            {foldable ? (
              <button
                type="button"
                className={`mission-group-head is-toggle${shown ? " is-open" : ""}`}
                aria-expanded={shown}
                onClick={() =>
                  setOpen((old) => {
                    const next = new Set(old);
                    if (next.has(status)) next.delete(status);
                    else next.add(status);
                    return next;
                  })
                }
              >
                <Icon name="chevron" />
                {head}
              </button>
            ) : (
              <div className="mission-group-head">{head}</div>
            )}
            {shown && (
              <ul className="list">
                {items.map((m) => (
                  <li key={m.id}>
                    <MissionRow mission={m} selected={m.id === selected} onOpen={() => onOpen(m.id)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

function MissionRow({ mission: m, selected, onOpen }: { mission: MissionSummary; selected: boolean; onOpen: () => void }) {
  const t = useT(missionsMessages);
  const when = fmtRange(m.start, m.end);
  const counts = countsLine(m);
  return (
    <button type="button" className="row mission-row" aria-current={selected || undefined} onClick={onOpen}>
      <span className="row-main">
        <span className="mission-row-top">
          <span className="row-title">{titleOf(m)}</span>
          <StatusBadge status={m.status} small />
        </span>
        {when && <span className="row-meta">{when}</span>}
        {m.objective && <span className="body-sm fg2 mission-excerpt">{m.objective}</span>}
        {(counts || m.sync || m.origin) && (
          <span className="mission-row-tags">
            {counts && <span className="row-meta">{counts}</span>}
            {m.sync && (
              <span className="badge badge-sm">
                <Icon name="send" />
                {t("shared")}
              </span>
            )}
            {m.origin && (
              <span className="badge badge-sm badge-info">
                <Icon name="info" />
                {t("fromOutpost", { name: m.origin.name })}
              </span>
            )}
          </span>
        )}
      </span>
    </button>
  );
}

/** The mission's status: icon + word (+ colour for ready and active). */
export function StatusBadge({ status, small = false }: { status: MissionStatus; small?: boolean }) {
  const s = STATUS_INFO[status];
  return (
    <span className={`badge ${s.cls}${small ? " badge-sm" : ""}`.trim()}>
      <Icon name={s.icon} />
      {s.label}
    </span>
  );
}
