import { toast } from "@outpost/ui/outpost.js";
import { useId, type ReactNode } from "react";
import { Dialog } from "../../app/Dialog";
import { Icon } from "../../ui/outpost";
import { byTime, type Draft } from "./lib";
import type { MissionDraft } from "./useMissionDraft";
import { translate, useT } from "../../app/i18n";
import { missionsMessages } from "./messages";

/** Label above, the control, helper or error below (DESIGN.md inputs). */
export function Field({
  label,
  help,
  error,
  children,
}: {
  label: string;
  help?: ReactNode;
  error?: string | null;
  /** gets the id to put on the control */
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={`field${error ? " is-error" : ""}`}>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {children(id)}
      {error ? (
        <span className="field-error">
          <Icon name="critical" />
          {error}
        </span>
      ) : (
        help && <span className="help">{help}</span>
      )}
    </div>
  );
}

/** Segmented control for a small set of choices. */
export function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="seg mission-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The add/edit dialog of one list entry: a form (Enter saves), Save
 * disabled until the entry is valid, Delete for an existing one.
 */
export function EntryDialog({
  title,
  saveLabel,
  valid,
  onSave,
  onDelete,
  onClose,
  children,
}: {
  title: string;
  saveLabel: string;
  valid: boolean;
  onSave: () => void;
  onDelete?: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useT(missionsMessages);
  return (
    <Dialog
      title={title}
      onClose={onClose}
      scroll
      onSubmit={() => {
        if (!valid) return;
        onSave();
        onClose();
      }}
      actions={
        <>
          {onDelete && (
            <button
              type="button"
              className="btn btn-ghost mission-dialog-delete"
              onClick={() => {
                onDelete();
                onClose();
              }}
            >
              <Icon name="trash" />
              {t("delete")}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={!valid}>
            {saveLabel}
          </button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}

export type ListField = "waypointList" | "timetable" | "team" | "checklist" | "comms" | "risks";
export type Item<K extends ListField> = Draft[K][number];

/**
 * Add, change and delete entries of one of the mission's lists; every
 * change goes into the draft (and so into the next autosave as the whole
 * list). Deleting offers Undo; a deleted waypoint or team member is
 * cleared from the timetable, like core does.
 */
export function listOps<K extends ListField>(m: MissionDraft, field: K) {
  const get = (d: Draft) => d[field] as Item<K>[];
  const set = (d: Draft, list: Item<K>[]): Partial<Draft> => {
    const out = (field === "timetable" ? byTime(list as Draft["timetable"]) : list) as Draft[K];
    return { [field]: out } as Partial<Draft>;
  };

  return {
    /** adds the entry, or replaces the one with its id */
    save(item: Item<K>) {
      m.change((d) => {
        const list = get(d);
        return set(d, list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]);
      });
    },
    patch(id: string, p: Partial<Item<K>>) {
      m.change((d) => set(d, get(d).map((x) => (x.id === id ? ({ ...x, ...p } as Item<K>) : x))));
    },
    replace(list: Item<K>[]) {
      m.change((d) => set(d, list));
    },
    remove(id: string) {
      let removed: Item<K> | undefined;
      let index = -1;
      m.change((d) => {
        const list = get(d);
        index = list.findIndex((x) => x.id === id);
        removed = list[index];
        const p = set(d, list.filter((x) => x.id !== id));
        if (field === "waypointList") p.timetable = d.timetable.map((e) => (e.waypointId === id ? { ...e, waypointId: null } : e));
        if (field === "team") p.timetable = d.timetable.map((e) => (e.assigneeId === id ? { ...e, assigneeId: null } : e));
        return p;
      });
      if (!removed) return;
      const back = removed;
      const t = translate(missionsMessages);
      toast(t("entryDeleted", { noun: t(`noun.${field}`) }), {
        action: t("undo"),
        onAction: () =>
          m.change((d) => {
            const list = get(d);
            if (list.some((x) => x.id === back.id)) return {};
            const next = [...list];
            next.splice(Math.min(index, next.length), 0, back);
            return set(d, next);
          }),
      });
    },
  };
}

/** Empty state inside a section. */
export function SectionEmpty({ icon, title, children }: { icon: string; title: string; children: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} />
      <p className="empty-title">{title}</p>
      <p>{children}</p>
    </div>
  );
}
