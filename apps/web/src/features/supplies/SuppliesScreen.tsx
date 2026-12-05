import {
  getSuppliesItemsQueryKey,
  getSuppliesStatusQueryKey,
  suppliesAdjust,
  suppliesCreate,
  suppliesRemove,
  suppliesSaveSettings,
  suppliesUpdate,
  useSuppliesItems,
  useSuppliesPeers,
  useSuppliesStatus,
  type PeerStock,
  type SuppliesSettings,
  type SuppliesStatus,
  type SupplyItem,
  type SupplyItemCategory,
} from "@outpost/api-client";
import { toast } from "@outpost/ui/outpost.js";
import { ago } from "../../app/format";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { useScrollTarget } from "../../app/target";
import { Dialog } from "../../app/Dialog";
import { Screen } from "../../app/Screen";
import { Badge, Banner, Icon, Illustration, Progress } from "../../ui/outpost";
import { ModuleGate } from "../modules/ModuleGate";
import { isRunning, useModule } from "../modules/useModules";
import "./supplies.css";
import { formatNumber, useT, type T } from "../../app/i18n";
import { useSocketEvent } from "../../app/realtime";
import { moduleMessages } from "../modules/messages";
import { suppliesMessages } from "./messages";

type ST = T<(typeof suppliesMessages)["en"]>;

/** Changes arrive live (Socket.IO); polling is only the fallback. */
const POLL_MS = 60_000;

export const CATEGORIES: { id: SupplyItemCategory; unit: string }[] = [
  { id: "water", unit: "L" },
  { id: "food", unit: "kg" },
  { id: "medicine", unit: "pcs" },
  { id: "hygiene", unit: "pcs" },
  { id: "power", unit: "pcs" },
  { id: "tools", unit: "pcs" },
  { id: "other", unit: "pcs" },
];

const num = (n: number) => formatNumber(n, undefined, { maximumFractionDigits: 2 });

/** Supplies: the household's emergency stock, expiry dates and days of water. */
export function SuppliesScreen({ item }: { item?: number } = {}) {
  const t = useT(suppliesMessages);
  const title = useT(moduleMessages)("label.supplies");
  const running = isRunning(useModule("supplies"));
  const status = useSuppliesStatus({ query: { enabled: running, refetchInterval: POLL_MS } }).data;
  const context = status
    ? [
        t("items", { count: status.items }),
        status.waterDays != null ? t("waterDays", { days: num(status.waterDays) }) : null,
        status.updatedAt ? t("updated", { age: ago(status.updatedAt) }) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  return (
    <Screen module="supplies" title={title} context={running ? context : undefined}>
      <ModuleGate id="supplies">
        <Supplies status={status} target={item} />
      </ModuleGate>
    </Screen>
  );
}

type Editing = { item: SupplyItem | null; category: SupplyItemCategory } | null;

function Supplies({ status, target }: { status: SuppliesStatus | undefined; target?: number }) {
  const t = useT(suppliesMessages);
  const qc = useQueryClient();
  const items = useSuppliesItems({ query: { refetchInterval: POLL_MS } });
  const [editing, setEditing] = useState<Editing>(null);
  const [settings, setSettings] = useState(false);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: getSuppliesItemsQueryKey() });
    void qc.invalidateQueries({ queryKey: getSuppliesStatusQueryKey() });
  };
  // live: another phone (or a sync) changed something; and once more after a reconnect (missed events)
  const { connected } = useSocketEvent("/supplies", "changed", refresh);
  useEffect(() => {
    if (connected) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  const list = items.data ?? [];
  const expired = list.filter((i) => i.expired);
  const expiring = list.filter((i) => i.expiring);
  const low = list.filter((i) => i.low);
  const names = (xs: SupplyItem[]) => xs.map((i) => i.name).join(", ");

  return (
    <div className="supplies vstack">
      {status && <Summary status={status} onSettings={() => setSettings(true)} />}

      {expired.length > 0 && (
        <Banner tone="crit" title={t("expiredTitle", { count: expired.length })}>
          {t("expiredBody", { count: expired.length, names: names(expired) })}
        </Banner>
      )}
      {expiring.length > 0 && (
        <Banner tone="cau" title={t("expiringTitle", { count: expiring.length, days: status?.settings.expiryWarningDays ?? 30 })}>
          {t("expiringBody", { count: expiring.length, names: names(expiring) })}
        </Banner>
      )}
      {low.length > 0 && (
        <Banner tone="cau" title={t("lowTitle", { count: low.length })}>
          {names(low)}.
        </Banner>
      )}
      {items.error && (
        <Banner tone="crit" title={t("loadFailed")}>
          {items.error.message}
        </Banner>
      )}

      <div className="supplies-bar">
        <h2 className="h2">{t("stock")}</h2>
        <button type="button" className="btn btn-primary" onClick={() => setEditing({ item: null, category: "water" })}>
          <Icon name="plus" />
          {t("addItem")}
        </button>
      </div>

      {items.isSuccess && list.length === 0 ? (
        <div className="empty">
          <Illustration name="supplies" />
          <p className="empty-title">{t("emptyTitle")}</p>
          <p>{t("emptyBody")}</p>
        </div>
      ) : (
        CATEGORIES.map((c) => {
          const inCat = list.filter((i) => i.category === c.id);
          if (!inCat.length) return null;
          return (
            <section key={c.id} className="supplies-section" aria-labelledby={`sup-${c.id}`}>
              <div className="supplies-section-head">
                <h3 className="label" id={`sup-${c.id}`}>
                  {t(`cat.${c.id}`)} · {inCat.length}
                </h3>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing({ item: null, category: c.id })}>
                  <Icon name="plus" />
                  {t("add")}
                </button>
              </div>
              <ul className="list supplies-list">
                {inCat.map((i) => (
                  <ItemRow key={i.id} t={t} item={i} target={i.id === target} onEdit={() => setEditing({ item: i, category: i.category })} onChanged={refresh} />
                ))}
              </ul>
            </section>
          );
        })
      )}

      <OtherDevices />

      {editing && <ItemDialog editing={editing} onClose={() => setEditing(null)} onSaved={refresh} />}
      {settings && status && <SettingsDialog settings={status.settings} onClose={() => setSettings(false)} onSaved={refresh} />}
    </div>
  );
}

/** Days of water against the target, and the counts. */
function Summary({ status, onSettings }: { status: SuppliesStatus; onSettings: () => void }) {
  const t = useT(suppliesMessages);
  const s = status.settings;
  const days = status.waterDays ?? 0;
  const ratio = Math.min(1, days / Math.max(1, s.targetDays));
  const short = days < s.targetDays;
  return (
    <article className="card supplies-summary">
      <div className="supplies-water">
        <div className="supplies-water-head">
          <span className="label">{t("water")}</span>
          {short ? (
            <Badge state={days < s.targetDays / 2 ? "crit" : "cau"} className="badge-sm">
              {t("belowTarget")}
            </Badge>
          ) : (
            <Badge state="ok" className="badge-sm">
              {t("enough")}
            </Badge>
          )}
        </div>
        <div className="supplies-readout">
          <span className="readout-value">{num(days)}</span>
          <span className="readout-unit">{t("ofDays", { days: s.targetDays })}</span>
        </div>
        <Progress ratio={ratio} />
        <p className="body-sm fg2">
          {t("waterLine", {
            litres: num(status.waterLitres),
            people: t("people", { count: s.people }),
            perDay: num(s.waterLitresPerDay),
          })}
        </p>
      </div>
      <Counts t={t} c={status} className="kv supplies-counts" />
      <button type="button" className="btn btn-sm supplies-settings" onClick={onSettings}>
        <Icon name="sliders" />
        {t("household")}
      </button>
    </article>
  );
}

/**
 * The stock of other outposts, as their last sync brought it: read only,
 * with its age. Shown only once a paired device has sent its supplies.
 */
/** The four counts, here and for a paired device. */
function Counts({ t, c, className }: { t: ST; c: Pick<SuppliesStatus, "items" | "expired" | "expiring" | "low">; className: string }) {
  return (
    <dl className={className}>
      <dt>{t("itemsLabel")}</dt>
      <dd>{c.items}</dd>
      <dt>{t("expired")}</dt>
      <dd>{c.expired}</dd>
      <dt>{t("expiring")}</dt>
      <dd>{c.expiring}</dd>
      <dt>{t("low")}</dt>
      <dd>{c.low}</dd>
    </dl>
  );
}

/** Expired / expiring / low badges of one item. */
function Flags({ t, i }: { t: ST; i: SupplyItem }) {
  return (
    <span className="supplies-flags">
      {i.expired ? (
        <Badge state="crit" className="badge-sm">
          {t("expired")}
        </Badge>
      ) : i.expiring ? (
        <Badge state="cau" className="badge-sm">
          {t("expiring")}
        </Badge>
      ) : null}
      {i.low && (
        <Badge state="cau" className="badge-sm">
          {t("low")}
        </Badge>
      )}
    </span>
  );
}

function OtherDevices() {
  const t = useT(suppliesMessages);
  const peers = useSuppliesPeers({ query: { refetchInterval: POLL_MS } }).data ?? [];
  if (!peers.length) return null;
  return (
    <section className="supplies-peers vstack" aria-labelledby="sup-peers">
      <div className="supplies-bar">
        <h2 className="h2" id="sup-peers">
          {t("otherDevices")}
        </h2>
      </div>
      <p className="help">{t("otherHelp")}</p>
      {peers.map((p) => (
        <PeerCard key={p.peerId} peer={p} t={t} />
      ))}
    </section>
  );
}

function PeerCard({ peer: p, t }: { peer: PeerStock; t: ST }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const st = p.status;
  const s = st.settings;
  return (
    <article className="card">
      <div className="card-head">
        <h3 className="h2">{p.peerName}</h3>
        <span className="label">{t("asOf", { age: ago(p.fetchedAt / 1000) })}</span>
      </div>
      <dl className="kv supplies-peer-kv">
        <dt>{t("water")}</dt>
        <dd>
          {t("peerWaterLine", {
            water: st.waterDays != null ? t("peerWater", { days: num(st.waterDays), target: s.targetDays }) : t("none"),
            litres: num(st.waterLitres),
            people: t("people", { count: s.people }),
          })}
        </dd>
      </dl>
      <Counts t={t} c={st} className="kv supplies-peer-kv" />
      {p.items.length > 0 && (
        <button type="button" className="btn btn-sm btn-ghost" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
          <Icon name="list" />
          {open ? t("hideItems") : t("showItems", { count: p.items.length })}
        </button>
      )}
      {open && (
        <ul className="list supplies-list" id={listId}>
          {p.items.map((i) => {
            const meta = [t(`cat.${i.category}`), i.location, expiryText(t, i)].filter(Boolean);
            return (
              <li key={i.id}>
                <div className="row static">
                  <span className="row-main">
                    <span className="row-title">{i.name}</span>
                    {meta.length > 0 && <span className="row-meta">{meta.join(" · ")}</span>}
                  </span>
                  <Flags t={t} i={i} />
                  <span className="row-value">
                    {num(i.quantity)} {i.unit}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}

function expiryText(t: ST, i: SupplyItem): string | null {
  if (!i.expires || i.daysLeft == null) return null;
  if (i.daysLeft < 0) return t("expiredOn", { date: i.expires });
  if (i.daysLeft === 0) return t("expiresToday");
  if (i.daysLeft <= 60) return t("expiresIn", { days: i.daysLeft });
  return t("until", { date: i.expires });
}

function ItemRow({
  t,
  item: i,
  target = false,
  onEdit,
  onChanged,
}: {
  t: ST;
  item: SupplyItem;
  target?: boolean;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const ref = useScrollTarget<HTMLLIElement>(target);
  const adjust = useMutation({ mutationFn: (delta: number) => suppliesAdjust(i.id, { delta }), onSettled: onChanged });
  const meta = [i.location, expiryText(t, i), i.minimum != null ? t("min", { n: num(i.minimum) }) : null].filter(Boolean);
  return (
    <li ref={ref} className={target ? "is-target" : undefined}>
      <div className="row-actions">
        <button type="button" className="row" onClick={onEdit} aria-label={t("edit", { name: i.name })}>
          <span className="row-main">
            <span className="row-title">{i.name}</span>
            {meta.length > 0 && <span className="row-meta">{meta.join(" · ")}</span>}
          </span>
          <Flags t={t} i={i} />
          <span className="row-value">
            {num(i.quantity)} {i.unit}
          </span>
        </button>
        <button
          type="button"
          className="btn btn-icon"
          aria-label={t("oneLessName", { name: i.name })}
          title={t("oneLess")}
          disabled={adjust.isPending || i.quantity <= 0}
          onClick={() => adjust.mutate(-1)}
        >
          <Icon name="minus" />
        </button>
        <button
          type="button"
          className="btn btn-icon"
          aria-label={t("oneMoreName", { name: i.name })}
          title={t("oneMore")}
          disabled={adjust.isPending}
          onClick={() => adjust.mutate(1)}
        >
          <Icon name="plus" />
        </button>
      </div>
    </li>
  );
}

/** "" -> null, "1,5" -> 1.5 */
function parseNumber(s: string): number | null {
  const t = s.trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

function ItemDialog({ editing, onClose, onSaved }: { editing: NonNullable<Editing>; onClose: () => void; onSaved: () => void }) {
  const t = useT(suppliesMessages);
  const i = editing.item;
  const [name, setName] = useState(i?.name ?? "");
  const [category, setCategory] = useState<SupplyItemCategory>(editing.category);
  const [quantity, setQuantity] = useState(i ? String(i.quantity) : "");
  const [unit, setUnit] = useState(i?.unit ?? CATEGORIES.find((c) => c.id === editing.category)!.unit);
  const [minimum, setMinimum] = useState(i?.minimum != null ? String(i.minimum) : "");
  const [expires, setExpires] = useState(i?.expires ?? "");
  const [location, setLocation] = useState(i?.location ?? "");
  const [note, setNote] = useState(i?.note ?? "");
  const id = useId();
  const f = (k: string) => `${id}-${k}`;

  const qty = parseNumber(quantity) ?? 0;
  const min = parseNumber(minimum);
  const invalid = !name.trim() || Number.isNaN(qty) || qty < 0 || (min != null && (Number.isNaN(min) || min < 0));

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        category,
        quantity: qty,
        unit: unit.trim(),
        minimum: min,
        expires: expires || null,
        location: location.trim() || null,
        note: note.trim() || null,
      };
      return i ? suppliesUpdate(i.id, body) : suppliesCreate(body);
    },
    onSuccess: () => {
      onSaved();
      onClose();
      toast(i ? t("saved") : t("addedToast", { name: name.trim() }));
    },
  });
  const remove = useMutation({
    mutationFn: () => suppliesRemove(i!.id),
    onSuccess: () => {
      onSaved();
      onClose();
      toast(t("deletedToast", { name: i!.name }));
    },
  });

  return (
    <Dialog
      title={i ? t("editItem") : t("addItem")}
      onClose={onClose}
      scroll
      onSubmit={() => !invalid && save.mutate()}
      actions={
        <>
          {i && (
            <button
              type="button"
              className="btn btn-crit supplies-delete"
              disabled={remove.isPending}
              onClick={() => window.confirm(t("confirmDelete", { name: i.name })) && remove.mutate()}
            >
              <Icon name="trash" />
              {t("delete")}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={invalid || save.isPending}>
            {i ? t("save") : t("add")}
          </button>
        </>
      }
    >
      <div className="field">
        <label className="label" htmlFor={f("name")}>
          {t("what")}
        </label>
        <input
          id={f("name")}
          className="input"
          required
          maxLength={100}
          placeholder={t("whatPlaceholder")}
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="field">
        <label className="label" htmlFor={f("cat")}>
          {t("category")}
        </label>
        <select
          id={f("cat")}
          className="select"
          value={category}
          onChange={(e) => {
            const next = e.target.value as SupplyItemCategory;
            // follow the category's usual unit while the user hasn't chosen one
            if (!i && unit === CATEGORIES.find((c) => c.id === category)!.unit) setUnit(CATEGORIES.find((c) => c.id === next)!.unit);
            setCategory(next);
          }}
        >
          {CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {t(`cat.${c.id}`)}
            </option>
          ))}
        </select>
      </div>
      <div className="supplies-fields">
        <div className="field">
          <label className="label" htmlFor={f("qty")}>
            {t("quantity")}
          </label>
          <input id={f("qty")} className="input mono" inputMode="decimal" placeholder="0" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor={f("unit")}>
            {t("unit")}
          </label>
          <input id={f("unit")} className="input" maxLength={20} list={f("units")} value={unit} onChange={(e) => setUnit(e.target.value)} />
          <datalist id={f("units")}>
            {["L", "ml", "kg", "g", "pcs", "packs", "cans", "boxes"].map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
        </div>
        <div className="field">
          <label className="label" htmlFor={f("min")}>
            {t("minimum")}
          </label>
          <input id={f("min")} className="input mono" inputMode="decimal" placeholder={t("none")} value={minimum} onChange={(e) => setMinimum(e.target.value)} />
        </div>
      </div>
      {category === "water" && <p className="help">{t("waterHelp")}</p>}
      <div className="field">
        <label className="label" htmlFor={f("exp")}>
          {t("bestBefore")}
        </label>
        <input id={f("exp")} className="input mono" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
      </div>
      <div className="field">
        <label className="label" htmlFor={f("loc")}>
          {t("where")}
        </label>
        <input id={f("loc")} className="input" maxLength={100} placeholder={t("wherePlaceholder")} value={location} onChange={(e) => setLocation(e.target.value)} />
      </div>
      <div className="field">
        <label className="label" htmlFor={f("note")}>
          {t("note")}
        </label>
        <textarea id={f("note")} className="textarea" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {(save.error ?? remove.error) && (
        <Banner tone="crit" title={t("didNotWork")}>
          {(save.error ?? remove.error)!.message}
        </Banner>
      )}
    </Dialog>
  );
}

function SettingsDialog({ settings, onClose, onSaved }: { settings: SuppliesSettings; onClose: () => void; onSaved: () => void }) {
  const t = useT(suppliesMessages);
  const [people, setPeople] = useState(String(settings.people));
  const [litres, setLitres] = useState(String(settings.waterLitresPerDay));
  const [target, setTarget] = useState(String(settings.targetDays));
  const [warn, setWarn] = useState(String(settings.expiryWarningDays));
  const id = useId();
  const values = {
    people: parseNumber(people),
    waterLitresPerDay: parseNumber(litres),
    targetDays: parseNumber(target),
    expiryWarningDays: parseNumber(warn),
  };
  const invalid =
    !Number.isInteger(values.people) ||
    values.people! < 1 ||
    values.waterLitresPerDay == null ||
    !(values.waterLitresPerDay > 0) ||
    !Number.isInteger(values.targetDays) ||
    values.targetDays! < 1 ||
    !Number.isInteger(values.expiryWarningDays) ||
    values.expiryWarningDays! < 0;

  const save = useMutation({
    mutationFn: () =>
      suppliesSaveSettings({
        people: values.people!,
        waterLitresPerDay: values.waterLitresPerDay!,
        targetDays: values.targetDays!,
        expiryWarningDays: values.expiryWarningDays!,
      }),
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  const field = (key: string, label: string, value: string, set: (v: string) => void, help?: string) => (
    <div className="field">
      <label className="label" htmlFor={`${id}-${key}`}>
        {label}
      </label>
      <input id={`${id}-${key}`} className="input mono" inputMode="decimal" value={value} onChange={(e) => set(e.target.value)} />
      {help && <span className="help">{help}</span>}
    </div>
  );

  return (
    <Dialog
      title={t("household")}
      onClose={onClose}
      onSubmit={() => !invalid && save.mutate()}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={invalid || save.isPending}>
            {t("save")}
          </button>
        </>
      }
    >
      {field("people", t("peopleLabel"), people, setPeople)}
      {field("litres", t("perDay"), litres, setLitres, t("perDayHelp"))}
      {field("target", t("target"), target, setTarget, t("targetHelp"))}
      {field("warn", t("warn"), warn, setWarn)}
      {save.error && (
        <Banner tone="crit" title={t("notSaved")}>
          {save.error.message}
        </Banner>
      )}
    </Dialog>
  );
}
