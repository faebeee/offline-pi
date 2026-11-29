import type { ChecklistItem, CommsChannel, Risk, TeamMember } from "@outpost/api-client";
import { useState } from "react";
import { Badge, Icon, Progress } from "../../ui/outpost";
import { EntryDialog, Field, listOps, SectionEmpty, Seg } from "./form";
import { GROUP_LABEL, GROUPS, LEVEL_INFO, LEVELS, LIMITS, newId, type CheckGroup, type RiskLevel } from "./lib";
import type { MissionDraft } from "./useMissionDraft";

function ListHead({ label, add, full, onAdd }: { label: string; add: string; full: boolean; onAdd: () => void }) {
  return (
    <div className="mission-list-head">
      <h3 className="label">{label}</h3>
      <button type="button" className="btn btn-sm" disabled={full} onClick={onAdd}>
        <Icon name="plus" />
        {add}
      </button>
    </div>
  );
}

/* ---------------------------------------------------------------- team --- */

export function Team({ m }: { m: MissionDraft }) {
  const ops = listOps(m, "team", "Team member");
  const team = m.draft.team;
  const [editing, setEditing] = useState<TeamMember | "new" | null>(null);
  return (
    <div className="mission-section">
      <ListHead label={`Team · ${team.length}`} add="Add person" full={team.length >= LIMITS.team} onAdd={() => setEditing("new")} />
      {team.length === 0 ? (
        <SectionEmpty icon="users" title="No team yet">
          Add who takes part, their role, callsign and how to reach them.
        </SectionEmpty>
      ) : (
        <ul className="list">
          {team.map((t) => (
            <li key={t.id}>
              <button type="button" className="row has-mono" onClick={() => setEditing(t)}>
                <span className="monogram" aria-hidden="true">
                  {(t.callsign || t.name).slice(0, 3)}
                </span>
                <span className="row-main">
                  <span className="row-title">{t.name}</span>
                  <span className="row-meta">{[t.role, t.callsign].filter(Boolean).join(" · ") || "No role"}</span>
                </span>
                {t.contact && <span className="row-value mission-value">{t.contact}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <MemberDialog
          member={editing === "new" ? null : editing}
          onSave={(x) => ops.save(x)}
          onDelete={editing !== "new" ? () => ops.remove(editing.id) : undefined}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function MemberDialog({
  member,
  onSave,
  onDelete,
  onClose,
}: {
  member: TeamMember | null;
  onSave: (x: TeamMember) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(member?.name ?? "");
  const [role, setRole] = useState(member?.role ?? "");
  const [callsign, setCallsign] = useState(member?.callsign ?? "");
  const [contact, setContact] = useState(member?.contact ?? "");
  return (
    <EntryDialog
      title={member ? "Edit team member" : "New team member"}
      saveLabel={member ? "Save" : "Add person"}
      valid={!!name.trim()}
      onClose={onClose}
      onDelete={onDelete}
      onSave={() =>
        onSave({ id: member?.id ?? newId(), name: name.trim(), role: role.trim(), callsign: callsign.trim(), contact: contact.trim() })
      }
    >
      <Field label="Name">
        {(id) => <input id={id} className="input" maxLength={60} autoComplete="off" autoFocus required value={name} onChange={(e) => setName(e.target.value)} />}
      </Field>
      <Field label="Role">
        {(id) => <input id={id} className="input" maxLength={60} autoComplete="off" placeholder="Lead, medic, driver" value={role} onChange={(e) => setRole(e.target.value)} />}
      </Field>
      <div className="mission-pair">
        <Field label="Callsign">
          {(id) => (
            <input
              id={id}
              className="input mono mission-upper"
              maxLength={30}
              autoComplete="off"
              placeholder="DELTA-2"
              value={callsign}
              onChange={(e) => setCallsign(e.target.value)}
            />
          )}
        </Field>
        <Field label="Contact" help="Phone, radio or where to find them.">
          {(id) => <input id={id} className="input" maxLength={100} autoComplete="off" value={contact} onChange={(e) => setContact(e.target.value)} />}
        </Field>
      </div>
    </EntryDialog>
  );
}

/* ----------------------------------------------------------- checklist --- */

export function Checklist({ m }: { m: MissionDraft }) {
  const ops = listOps(m, "checklist", "Item");
  const list = m.draft.checklist;
  const [editing, setEditing] = useState<ChecklistItem | { group: CheckGroup } | null>(null);
  const done = list.filter((c) => c.done).length;
  const full = list.length >= LIMITS.checklist;
  return (
    <div className="mission-section">
      <ListHead label={`Checklist · ${done}/${list.length} done`} add="Add item" full={full} onAdd={() => setEditing({ group: "gear" })} />
      {list.length > 0 && <Progress ratio={done / list.length} />}
      {list.length === 0 ? (
        <SectionEmpty icon="crate" title="Nothing to check yet">
          List the gear to pack and the tasks to do before and during the mission.
        </SectionEmpty>
      ) : (
        GROUPS.map((g) => {
          const items = list.filter((c) => c.group === g);
          if (!items.length) return null;
          const groupDone = items.filter((c) => c.done).length;
          return (
            <section key={g} className="vstack" aria-label={GROUP_LABEL[g]}>
              <div className="mission-list-head">
                <h4 className="label">
                  {GROUP_LABEL[g]} · {groupDone}/{items.length}
                </h4>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={full}
                  onClick={() => setEditing({ group: g })}
                  aria-label={`Add to ${GROUP_LABEL[g]}`}
                >
                  <Icon name="plus" />
                  Add
                </button>
              </div>
              <ul className="list">
                {items.map((c) => (
                  <li key={c.id} className={`row-actions${c.done ? " is-done" : ""}`}>
                    <label className="check mission-check">
                      <input
                        type="checkbox"
                        checked={c.done}
                        aria-label={`Done: ${c.text}`}
                        onChange={(e) => ops.patch(c.id, { done: e.target.checked })}
                      />
                    </label>
                    <button type="button" className="row" onClick={() => setEditing(c)}>
                      <span className="row-main">
                        <span className="row-title mission-check-text">{c.text}</span>
                      </span>
                      {c.quantity && <span className="row-value">× {c.quantity}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
      {editing && (
        <ItemDialog
          item={"id" in editing ? editing : null}
          group={editing.group}
          onSave={(x) => ops.save(x)}
          onDelete={"id" in editing ? () => ops.remove(editing.id) : undefined}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

const GROUP_OPTIONS = GROUPS.map((g) => ({ value: g, label: GROUP_LABEL[g] }));

function ItemDialog({
  item,
  group: startGroup,
  onSave,
  onDelete,
  onClose,
}: {
  item: ChecklistItem | null;
  group: CheckGroup;
  onSave: (x: ChecklistItem) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(item?.text ?? "");
  const [group, setGroup] = useState<CheckGroup>(item?.group ?? startGroup);
  const [quantity, setQuantity] = useState(item?.quantity ?? "");
  const [done, setDone] = useState(item?.done ?? false);
  return (
    <EntryDialog
      title={item ? "Edit item" : "New item"}
      saveLabel={item ? "Save item" : "Add item"}
      valid={!!text.trim()}
      onClose={onClose}
      onDelete={onDelete}
      onSave={() => onSave({ id: item?.id ?? newId(), text: text.trim(), group, quantity: quantity.trim(), done })}
    >
      <div className="field">
        <span className="label">Group</span>
        <Seg<CheckGroup> label="Group" value={group} options={GROUP_OPTIONS} onChange={setGroup} />
      </div>
      <Field label="Item">
        {(id) => (
          <input
            id={id}
            className="input"
            maxLength={200}
            autoComplete="off"
            autoFocus
            required
            placeholder={group === "gear" ? "Water filter" : group === "task" ? "Tell base the route" : ""}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        )}
      </Field>
      <Field label="Quantity" help='Free text, e.g. "2" or "10 L".'>
        {(id) => <input id={id} className="input mono" maxLength={20} autoComplete="off" value={quantity} onChange={(e) => setQuantity(e.target.value)} />}
      </Field>
      <label className="check">
        <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />
        Done
      </label>
    </EntryDialog>
  );
}

/* --------------------------------------------------------------- comms --- */

export function Comms({ m }: { m: MissionDraft }) {
  const ops = listOps(m, "comms", "Channel");
  const list = m.draft.comms;
  const [editing, setEditing] = useState<CommsChannel | "new" | null>(null);
  return (
    <div className="mission-section">
      <ListHead label={`Comms · ${list.length}`} add="Add channel" full={list.length >= LIMITS.comms} onAdd={() => setEditing("new")} />
      {list.length === 0 ? (
        <SectionEmpty icon="signal" title="No channels yet">
          Note the radio channels, frequencies and numbers the team uses, and when to check in.
        </SectionEmpty>
      ) : (
        <ul className="list">
          {list.map((c) => (
            <li key={c.id}>
              <button type="button" className="row" onClick={() => setEditing(c)}>
                <span className="row-main">
                  <span className="row-title">{c.label}</span>
                  {c.note && <span className="body-sm fg2 mission-excerpt">{c.note}</span>}
                </span>
                {c.value && <span className="row-value mission-value">{c.value}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <ChannelDialog
          channel={editing === "new" ? null : editing}
          onSave={(x) => ops.save(x)}
          onDelete={editing !== "new" ? () => ops.remove(editing.id) : undefined}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function ChannelDialog({
  channel,
  onSave,
  onDelete,
  onClose,
}: {
  channel: CommsChannel | null;
  onSave: (x: CommsChannel) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(channel?.label ?? "");
  const [value, setValue] = useState(channel?.value ?? "");
  const [note, setNote] = useState(channel?.note ?? "");
  return (
    <EntryDialog
      title={channel ? "Edit channel" : "New channel"}
      saveLabel={channel ? "Save channel" : "Add channel"}
      valid={!!label.trim()}
      onClose={onClose}
      onDelete={onDelete}
      onSave={() => onSave({ id: channel?.id ?? newId(), label: label.trim(), value: value.trim(), note: note.trim() })}
    >
      <Field label="Channel">
        {(id) => (
          <input id={id} className="input" maxLength={60} autoComplete="off" autoFocus required placeholder="Base, PMR 3, satellite phone" value={label} onChange={(e) => setLabel(e.target.value)} />
        )}
      </Field>
      <Field label="Frequency, channel or number">
        {(id) => <input id={id} className="input mono" maxLength={60} autoComplete="off" placeholder="446.03125 MHz" value={value} onChange={(e) => setValue(e.target.value)} />}
      </Field>
      <Field label="Note" help="E.g. check in every full hour.">
        {(id) => <textarea id={id} className="textarea" rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />}
      </Field>
    </EntryDialog>
  );
}

/* --------------------------------------------------------------- risks --- */

export function Risks({ m }: { m: MissionDraft }) {
  const ops = listOps(m, "risks", "Risk");
  const list = m.draft.risks;
  const [editing, setEditing] = useState<Risk | "new" | null>(null);
  return (
    <div className="mission-section">
      <ListHead label={`Risks · ${list.length}`} add="Add risk" full={list.length >= LIMITS.risks} onAdd={() => setEditing("new")} />
      {list.length === 0 ? (
        <SectionEmpty icon="caution" title="No risks noted">
          Think through what could go wrong (weather, terrain, injuries, lost contact) and what the team does then.
        </SectionEmpty>
      ) : (
        <ul className="list">
          {list.map((r) => (
            <li key={r.id}>
              <button type="button" className="row" onClick={() => setEditing(r)}>
                <span className="row-main">
                  <span className="row-title">{r.title}</span>
                  {r.mitigation && <span className="body-sm fg2 mission-excerpt">{r.mitigation}</span>}
                </span>
                <Badge state={LEVEL_INFO[r.level].state} className="badge-sm">
                  {LEVEL_INFO[r.level].label}
                </Badge>
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <RiskDialog
          risk={editing === "new" ? null : editing}
          onSave={(x) => ops.save(x)}
          onDelete={editing !== "new" ? () => ops.remove(editing.id) : undefined}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

const LEVEL_OPTIONS = LEVELS.map((l) => ({ value: l, label: LEVEL_INFO[l].label }));

function RiskDialog({
  risk,
  onSave,
  onDelete,
  onClose,
}: {
  risk: Risk | null;
  onSave: (x: Risk) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(risk?.title ?? "");
  const [level, setLevel] = useState<RiskLevel>(risk?.level ?? "medium");
  const [mitigation, setMitigation] = useState(risk?.mitigation ?? "");
  return (
    <EntryDialog
      title={risk ? "Edit risk" : "New risk"}
      saveLabel={risk ? "Save risk" : "Add risk"}
      valid={!!title.trim()}
      onClose={onClose}
      onDelete={onDelete}
      onSave={() => onSave({ id: risk?.id ?? newId(), title: title.trim(), level, mitigation: mitigation.trim() })}
    >
      <Field label="Risk">
        {(id) => (
          <input id={id} className="input" maxLength={120} autoComplete="off" autoFocus required placeholder="River crossing after rain" value={title} onChange={(e) => setTitle(e.target.value)} />
        )}
      </Field>
      <div className="field">
        <span className="label">Level</span>
        <Seg<RiskLevel> label="Level" value={level} options={LEVEL_OPTIONS} onChange={setLevel} />
      </div>
      <Field label="Mitigation" help="What lowers the risk, and what to do if it happens.">
        {(id) => <textarea id={id} className="textarea" rows={4} maxLength={1000} value={mitigation} onChange={(e) => setMitigation(e.target.value)} />}
      </Field>
    </EntryDialog>
  );
}
