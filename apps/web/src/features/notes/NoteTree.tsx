import type { CSSProperties } from "react";
import { Badge, Icon } from "../../ui/outpost";
import { titleOf, type TreeNode } from "./tree";
import { useT } from "../../app/i18n";
import { notesMessages } from "./messages";

/**
 * The notes as a nested, collapsible list. While filtering, `visible` holds
 * the matches and their ancestors, all shown open.
 */
export function NoteTree({
  nodes,
  visible,
  expanded,
  selected,
  busy,
  onToggle,
  onOpen,
  onAdd,
}: {
  nodes: TreeNode[];
  visible: Set<string> | null;
  expanded: Set<string>;
  selected: string | null;
  busy: boolean;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
  onAdd: (parentId: string) => void;
}) {
  const t = useT(notesMessages);
  const shown = visible ? nodes.filter((n) => visible.has(n.note.id)) : nodes;
  if (!shown.length) return null;
  return (
    <ul className={nodes[0]?.depth ? "notes-tree-group" : "notes-tree"}>
      {shown.map((n) => {
        const { note } = n;
        const title = titleOf(note);
        const kids = visible ? n.children.filter((c) => visible.has(c.note.id)) : n.children;
        const open = kids.length > 0 && (visible !== null || expanded.has(note.id));
        return (
          <li key={note.id}>
            <div className="notes-node" style={{ "--depth": n.depth } as CSSProperties}>
              {kids.length > 0 && visible !== null ? (
                // filtering: every match is shown open
                <span className="notes-twisty is-open" aria-hidden="true">
                  <Icon name="chevron" />
                </span>
              ) : kids.length > 0 ? (
                <button
                  type="button"
                  className={`btn btn-ghost notes-twisty${open ? " is-open" : ""}`}
                  aria-expanded={open}
                  aria-label={t(open ? "collapse" : "expand", { title })}
                  onClick={() => onToggle(note.id)}
                >
                  <Icon name="chevron" />
                </button>
              ) : (
                <span className="notes-twisty" aria-hidden="true" />
              )}
              <button
                type="button"
                className="notes-open"
                aria-current={selected === note.id ? "true" : undefined}
                onClick={() => onOpen(note.id)}
              >
                <span className="notes-open-title">{title}</span>
                {(note.sync || note.origin || (!open && n.children.length > 0)) && (
                  <span className="notes-open-meta">
                    {note.sync && (
                      <Badge state="info" className="badge-sm">
                        {t("sharedBadge")}
                      </Badge>
                    )}
                    {note.origin && <span className="label">{t("from", { name: note.origin.name })}</span>}
                    {!open && n.children.length > 0 && <span className="label">{t("inside", { count: n.children.length })}</span>}
                  </span>
                )}
              </button>
              <button
                type="button"
                className="btn btn-icon btn-ghost notes-add"
                aria-label={t("newInsideOf", { title })}
                title={t("newInside")}
                disabled={busy}
                onClick={() => onAdd(note.id)}
              >
                <Icon name="plus" />
              </button>
            </div>
            {open && (
              <NoteTree
                nodes={n.children}
                visible={visible}
                expanded={expanded}
                selected={selected}
                busy={busy}
                onToggle={onToggle}
                onOpen={onOpen}
                onAdd={onAdd}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
