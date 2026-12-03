import type { PowerEvent } from "@outpost/api-client";
import { STATUS, utcDateTime } from "@outpost/ui/outpost.js";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../ui/outpost";
import { SmBadge } from "./parts";
import { useT } from "../../app/i18n";
import { frameMessages } from "../../app/messages";
import { systemMessages } from "./messages";

/** Events shown on the card; the rest are in the dialog. */
const ON_CARD = 5;

const EVENT_TEXT = {
  "under-voltage": ["evUnderVoltage", "cleared", "crit"],
  throttled: ["evThrottled", "ended", "crit"],
  "freq-capped": ["evCapped", "ended", "cau"],
  "soft-temp-limit": ["evSoftLimit", "ended", "cau"],
} as const;

function EventList({ events }: { events: PowerEvent[] }) {
  const t = useT(systemMessages);
  return (
    <ul className="list">
      {events.length ? (
        events.map((e, i) => {
          const text = EVENT_TEXT[e.kind as keyof typeof EVENT_TEXT];
          const name = text ? t(text[0]) : e.kind;
          const endWord = t(text?.[1] ?? "ended");
          const tone = text?.[2] ?? "cau";
          const tn = e.active ? tone : "ok";
          return (
            <li key={`${e.t}-${e.kind}-${i}`}>
              <div className="row static">
                <Icon name={STATUS[tn].icon} className={`i-${tn}`} />
                <div className="row-main">
                  <span className="row-title">
                    {name}
                    {e.active ? "" : ` ${endWord}`}
                  </span>
                  <span className="row-meta">{utcDateTime(e.t)}</span>
                </div>
                <span className="row-value">
                  <SmBadge tone={tn}>{e.active ? t("started") : endWord}</SmBadge>
                </span>
              </div>
            </li>
          );
        })
      ) : (
        <li>
          <div className="row static">
            <span className="row-main fg2 body-sm">{t("noEvents")}</span>
          </div>
        </li>
      )}
    </ul>
  );
}

/**
 * The Power events card: the newest five changes of the firmware's
 * under-voltage and throttling flags; ALL opens a dialog with every recorded
 * event (core keeps the last 200).
 */
export function PowerEventsCard({ events }: { events: PowerEvent[] }) {
  const t = useT(systemMessages);
  const [open, setOpen] = useState(false);
  const newest = [...events].reverse();
  return (
    <article className="card">
      <div className="card-head">
        <h2 className="h2">{t("powerEvents")}</h2>
        {events.length > ON_CARD && (
          <button type="button" className="btn btn-sm" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            {t("all", { count: events.length })}
          </button>
        )}
      </div>
      <p className="help">
        {t("eventsHelp", { latest: events.length > ON_CARD ? t("latest", { shown: ON_CARD, total: events.length }) : "" })}
      </p>
      <EventList events={newest.slice(0, ON_CARD)} />
      {open && <PowerEventsDialog events={newest} onClose={() => setOpen(false)} />}
    </article>
  );
}

function PowerEventsDialog({ events, onClose }: { events: PowerEvent[]; onClose: () => void }) {
  const t = useT(systemMessages);
  const close = useT(frameMessages)("close");
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className="dialog dialog-scroll"
      aria-labelledby="sys-events-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // a click on the backdrop lands on the <dialog> itself
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="dialog-head">
        <h2 className="h2" id="sys-events-title">
          {t("powerEvents")}
        </h2>
        <span className="label">{t("recorded", { count: events.length })}</span>
        <button type="button" className="btn btn-icon" aria-label={close} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="dialog-body">
        <p className="help">{t("eventsDialogHelp")}</p>
        <EventList events={events} />
      </div>
    </dialog>
  );
}
