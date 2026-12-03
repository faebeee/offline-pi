import { Fragment, useState, type ReactNode } from "react";
import { Icon } from "../ui/outpost";
import { Dialog } from "./Dialog";
import { useT } from "./i18n";
import { frameMessages } from "./messages";

export type RowAction = {
  key: string;
  icon: string;
  /** the visible text in the sheet ("Rename") */
  label: string;
  /** what a screen reader says for the icon button ("Rename notes.pdf") */
  name: string;
  /** the icon button's tooltip; on a disabled action also why, shown in the sheet */
  title?: string;
  disabled?: boolean;
  /** a destructive action: red in the sheet */
  crit?: boolean;
  /** a link instead of a button (download) */
  href?: string;
  download?: string;
  onClick?: () => void;
  /** shown inline instead of the icon button (a select); the sheet still shows the button */
  inline?: ReactNode;
};

/**
 * A row's trailing actions (inside .row-actions): icon buttons on a wide
 * screen; on a phone, with more than FOLD of them, one "more" button that
 * opens them as a sheet with the row's full name, so the row keeps its room.
 */
export function RowActions({ title, actions, fold = 2 }: { title: string; actions: (RowAction | false | null | undefined)[]; fold?: number }) {
  const t = useT(frameMessages);
  const [open, setOpen] = useState(false);
  const shown = actions.filter((a): a is RowAction => !!a);
  const folding = shown.length > fold;
  return (
    <>
      <span className={`row-acts${folding ? " is-folding" : ""}`}>
        {shown.map((a) =>
          a.inline ? (
            <Fragment key={a.key}>{a.inline}</Fragment>
          ) : a.href ? (
            <a key={a.key} className="btn btn-icon" href={a.href} download={a.download} aria-label={a.name} title={a.title ?? a.label}>
              <Icon name={a.icon} />
            </a>
          ) : (
            <button
              key={a.key}
              type="button"
              className="btn btn-icon"
              aria-label={a.name}
              title={a.title ?? a.label}
              disabled={a.disabled}
              onClick={a.onClick}
            >
              <Icon name={a.icon} />
            </button>
          ),
        )}
      </span>
      {folding && (
        <button type="button" className="btn btn-icon row-more" aria-label={t("actionsFor", { name: title })} aria-haspopup="dialog" title={t("more")} onClick={() => setOpen(true)}>
          <Icon name="more" />
        </button>
      )}
      {open && (
        <Dialog title={title} onClose={() => setOpen(false)}>
          <div className="action-sheet">
            {shown.map((a) => {
              const body = (
                <>
                  <Icon name={a.icon} />
                  <span className="row-main">
                    <span className="row-title">{a.label}</span>
                    {a.disabled && a.title && <span className="row-meta">{a.title}</span>}
                  </span>
                </>
              );
              return a.href ? (
                <a key={a.key} className="row" href={a.href} download={a.download} onClick={() => setOpen(false)}>
                  {body}
                </a>
              ) : (
                <button
                  key={a.key}
                  type="button"
                  className={`row${a.crit ? " is-crit" : ""}`}
                  disabled={a.disabled}
                  onClick={() => {
                    setOpen(false);
                    a.onClick?.();
                  }}
                >
                  {body}
                </button>
              );
            })}
          </div>
        </Dialog>
      )}
    </>
  );
}
