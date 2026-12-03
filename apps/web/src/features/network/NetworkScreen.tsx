import {
  getNetworkClientsQueryKey,
  getNetworkStatusQueryKey,
  networkBlock,
  networkForget,
  networkSetName,
  networkUnblock,
  useNetworkClients,
  useNetworkStatus,
  type HotspotClient,
  type NetworkStatus,
} from "@outpost/api-client";
import { toast } from "@outpost/ui/outpost.js";
import { ago, bytes } from "../../app/format";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Fragment, useState, type ReactNode } from "react";
import { useMe } from "../../app/auth";
import { Screen } from "../../app/Screen";
import { Badge, Banner, Icon, Illustration } from "../../ui/outpost";
import { ModuleGate } from "../modules/ModuleGate";
import { isRunning, useModule } from "../modules/useModules";
import { duration, monogram, signalText, title } from "./format";
import "./network.css";
import { formatDate, useT } from "../../app/i18n";
import { networkMessages } from "./messages";

const POLL_MS = 5000;

/** Network: the devices on the Pi's Wi-Fi hotspot, inspect and block them. */
export function NetworkScreen() {
  const t = useT(networkMessages);
  const running = isRunning(useModule("network"));
  const status = useNetworkStatus({
    query: {
      enabled: running,
      refetchInterval: POLL_MS,
    },
  }).data;

  const context = status?.interfaceFound
    ? [
        status.ssid,
        status.channel ? t("channel", { n: status.channel }) : null,
        t("connectedN", { count: status.connected }),
        status.blocked ? t("blockedN", { count: status.blocked }) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  return (
    <Screen module="network" title={t("title")} context={running ? context : undefined}>
      <ModuleGate id="network">
        <Devices status={status} />
      </ModuleGate>
    </Screen>
  );
}

/** What is wrong with the hotspot or with blocking, as banners. */
function StatusBanners({ status }: { status: NetworkStatus }) {
  const t = useT(networkMessages);
  const e = status.enforcer;
  return (
    <>
      {!status.iwAvailable || !status.interfaceFound ? (
        <Banner tone="info" title={t("noHotspot")}>
          {status.iwAvailable ? t("noIface", { iface: status.interface ?? t("apMode") }) : t("noTools")}
        </Banner>
      ) : status.mode !== "ap" ? (
        <Banner tone="info" title={t("hotspotOff")}>
          {t("clientMode", { iface: status.interface ?? "", ssid: status.ssid ? `“${status.ssid}”` : t("aWifi") })}{" "}
          <code>./install.sh</code> {t("or")} <code>./manage.sh network hotspot on</code>.
        </Banner>
      ) : null}
      {!e.installed ? (
        <Banner tone="cau" title={t("notEnforced")}>
          {t("notEnforcedBody")} <code>./manage.sh network install-guard</code>
        </Banner>
      ) : e.error ? (
        <Banner tone="crit" title={t("helperFailed")}>
          {e.error}. {t("see")} <code>journalctl -u outpost-network-guard.service</code> {t("onPi")}
        </Banner>
      ) : null}
      {!status.leasesReadable && (
        <Banner tone="info" title={t("noLeases")}>
          {t("noLeasesBody")}
        </Banner>
      )}
    </>
  );
}

function Devices({ status }: { status: NetworkStatus | undefined }) {
  const t = useT(networkMessages);
  const clients = useNetworkClients({ query: { refetchInterval: POLL_MS } });
  const list = clients.data ?? [];
  const connected = list.filter((c) => c.connected);
  const blocked = list.filter((c) => !c.connected && c.blocked);
  const seen = list.filter((c) => !c.connected && !c.blocked);

  return (
    <div className="net vstack">
      {status && <StatusBanners status={status} />}
      {clients.error && (
        <Banner tone="crit" title={t("loadFailed")}>
          {clients.error.message}
        </Banner>
      )}
      {clients.isSuccess && list.length === 0 ? (
        <div className="empty">
          <Illustration name="network" />
          <p className="empty-title">{t("noDevices")}</p>
          <p>{t("noDevicesBody")}</p>
        </div>
      ) : (
        <>
          <Section title={t("connected")} items={connected} empty={t("nobody")} />
          {blocked.length > 0 && <Section title={t("blocked")} items={blocked} />}
          {seen.length > 0 && <Section title={t("seenBefore")} items={seen} hint={t("last30")} />}
        </>
      )}
    </div>
  );
}

function Section({ title: heading, items, empty, hint }: { title: string; items: HotspotClient[]; empty?: string; hint?: string }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (mac: string) =>
    setOpen((old) => {
      const next = new Set(old);
      if (next.has(mac)) next.delete(mac);
      else next.add(mac);
      return next;
    });

  return (
    <section className="net-section">
      <div className="net-section-head">
        <h2 className="h2">
          {heading} <span className="net-count">· {items.length}</span>
        </h2>
        {hint && <span className="help">{hint}</span>}
      </div>
      {items.length === 0 ? (
        <p className="help">{empty}</p>
      ) : (
        <ul className="list net-list">
          {items.map((c) => (
            <DeviceRow key={c.mac} c={c} open={open.has(c.mac)} onToggle={() => toggle(c.mac)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function DeviceRow({ c, open, onToggle }: { c: HotspotClient; open: boolean; onToggle: () => void }) {
  const t = useT(networkMessages);
  const detailId = `net-${c.mac.replaceAll(":", "")}`;
  const st = c.station;
  const meta = [c.mac, c.ip, c.connected ? signalText(st?.signalDbm) : ago(c.lastSeen)].filter(Boolean);
  const vendor = c.randomized ? t("privateAddr") : (c.vendor ?? t("unknownVendor"));

  const rows: [string, ReactNode][] = [];
  const add = (k: string, v: ReactNode | null | undefined) => {
    if (v != null && v !== "") rows.push([k, v]);
  };
  add(t("name"), c.name);
  add(t("mac"), <span className="mono">{c.mac}</span>);
  add(t("vendor"), c.randomized ? t("randomizedBody") : (c.vendor ?? t("notInRegistry")));
  add(t("ip"), c.ip && <span className="mono">{c.ip}</span>);
  add(t("hostname"), c.hostname);
  if (st) {
    add(
      t("signal"),
      st.signalDbm == null ? null : `${signalText(st.signalDbm)}${st.signalAvgDbm != null ? t("avg", { dbm: st.signalAvgDbm }) : ""}`,
    );
    add(t("connectedFor"), duration(st.connectedSeconds));
    add(
      t("lastActivity"),
      st.inactiveMs == null
        ? null
        : st.inactiveMs < 1000
          ? t("justNow")
          : t("agoTime", { time: duration(Math.round(st.inactiveMs / 1000)) }),
    );
    add(
      t("traffic"),
      st.rxBytes == null && st.txBytes == null ? null : t("trafficValue", { sent: bytes(st.rxBytes), received: bytes(st.txBytes) }),
    );
    add(
      t("linkSpeed"),
      [st.txBitrate && t("toDevice", { rate: st.txBitrate }), st.rxBitrate && t("fromDevice", { rate: st.rxBitrate })]
        .filter(Boolean)
        .join(" · "),
    );
  } else {
    add(t("lastSeen"), ago(c.lastSeen));
  }
  add(t("firstSeen"), c.firstSeen ? ago(c.firstSeen) : null);
  add(
    t("lease"),
    c.leaseExpires ? t("until", { time: formatDate(c.leaseExpires * 1000, { dateStyle: "medium", timeStyle: "short" }) }) : null,
  );
  if (c.blocked) {
    add(t("blocked"), `${ago(c.blockedAt)}${c.note ? ` · ${c.note}` : ""}`);
    add(t("firewall"), c.enforced ? t("enforced") : t("pending"));
  }

  return (
    <li className={open ? "is-open" : undefined}>
      <button type="button" className="row has-mono" aria-expanded={open} aria-controls={detailId} onClick={onToggle}>
        <span className="monogram" aria-hidden="true">
          {monogram(c)}
        </span>
        <span className="row-main">
          <span className="row-title">{title(c)}</span>
          <span className="row-meta">{meta.join(" · ")}</span>
          <span className="row-meta net-vendor">{vendor}</span>
        </span>
        {c.you && (
          <span className="badge badge-sm badge-acc">
            <Icon name="locate" />
            {t("you")}
          </span>
        )}
        {c.blocked &&
          (c.enforced ? (
            <Badge state="crit" className="badge-sm">
              {t("blockedBadge")}
            </Badge>
          ) : (
            <Badge state="cau" className="badge-sm">
              {t("blockPending")}
            </Badge>
          ))}
        <Icon name="chevron" className="row-chevron" />
      </button>
      <div className="net-detail" id={detailId} hidden={!open}>
        <dl className="kv">
          {rows.map(([k, v]) => (
            <Fragment key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </Fragment>
          ))}
        </dl>
        {open && <DeviceActions c={c} />}
      </div>
    </li>
  );
}

/** Name / block / unblock / forget (admins only, like module start/stop). */
function DeviceActions({ c }: { c: HotspotClient }) {
  const t = useT(networkMessages);
  const qc = useQueryClient();
  const { isAdmin } = useMe();
  const [name, setName] = useState(c.name ?? "");
  const rename = useMutation({
    mutationFn: () => networkSetName(c.mac, { name: name.trim() || null }),
    onSuccess: () => toast(name.trim() ? t("named", { name: name.trim() }) : t("nameRemoved")),
    onSettled: () => void qc.invalidateQueries({ queryKey: getNetworkClientsQueryKey() }),
  });
  const [note, setNote] = useState("");
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: getNetworkClientsQueryKey() });
    void qc.invalidateQueries({ queryKey: getNetworkStatusQueryKey() });
  };
  const action = useMutation({
    mutationFn: async (kind: "block" | "unblock" | "forget") => {
      if (kind === "block") await networkBlock(c.mac, { note: note.trim() || undefined });
      else if (kind === "unblock") await networkUnblock(c.mac);
      else await networkForget(c.mac);
    },
    onSettled: refresh,
  });

  const block = () => {
    if (
      c.you &&
      !window.confirm(t("blockSelf"))
    )
      return;
    action.mutate("block");
  };

  return (
    <div className="net-actions vstack">
      <form
        className="net-buttons"
        onSubmit={(e) => {
          e.preventDefault();
          rename.mutate();
        }}
      >
        <div className="field net-note">
          <label className="label" htmlFor={`name-${c.mac}`}>
            {t("name")}
          </label>
          <input
            id={`name-${c.mac}`}
            className="input"
            maxLength={40}
            placeholder={c.hostname ?? t("namePlaceholder")}
            value={name}
            disabled={!isAdmin}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <button type="submit" className="btn" disabled={!isAdmin || rename.isPending || name.trim() === (c.name ?? "")}>
          <Icon name="edit" />
          {name.trim() || !c.name ? t("saveName") : t("removeName")}
        </button>
      </form>
      {c.blocked ? (
        <div className="net-buttons">
          <button type="button" className="btn" disabled={action.isPending} onClick={() => action.mutate("unblock")}>
            <Icon name="ok" />
            {t("unblock")}
          </button>
        </div>
      ) : (
        <div className="net-buttons">
          <div className="field net-note">
            <label className="label" htmlFor={`note-${c.mac}`}>
              {t("note")}
            </label>
            <input
              id={`note-${c.mac}`}
              className="input"
              maxLength={100}
              placeholder={t("notePlaceholder")}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <button type="button" className="btn btn-crit" disabled={action.isPending} onClick={block}>
            <Icon name="power" />
            {t("block")}
          </button>
          {!c.connected && (
            <button type="button" className="btn" disabled={action.isPending} onClick={() => action.mutate("forget")}>
              <Icon name="trash" />
              {t("forget")}
            </button>
          )}
        </div>
      )}
      {rename.error && (
        <Banner tone="crit" title={t("nameNotSaved")}>
          {rename.error.message}
        </Banner>
      )}
      {action.error && (
        <Banner tone="crit" title={t("didNotWork")}>
          {action.error.message}
        </Banner>
      )}
    </div>
  );
}
