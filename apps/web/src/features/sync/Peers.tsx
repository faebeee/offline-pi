import {
  getSyncStatusQueryKey,
  syncAddPeer,
  syncCancelCode,
  syncExportBundle,
  syncNewCode,
  syncRemovePeer,
  syncRun,
  syncSetAuto,
  useSyncNearby,
  useSyncPreview,
  type NearbyOutpost,
  type PairCode,
  type PeerView,
} from "@outpost/api-client";
import { toast, utcDateTime } from "@outpost/ui/outpost.js";
import { ago } from "../../app/format";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { Dialog } from "../../app/Dialog";
import { Badge, Banner, Icon, Illustration } from "../../ui/outpost";
import { countdown, formatCode, profileSummary } from "./lib";
import { PreviewDialog } from "./PreviewDialog";
import { useApplyRun } from "./useSyncLive";
import { useT } from "../../app/i18n";
import { Rich } from "../../app/Rich";
import { syncMessages } from "./messages";

/** The paired devices, one card each, or the empty state. */
export function Peers({ peers, busy, onSharing }: { peers: PeerView[]; busy: boolean; onSharing: (p: PeerView) => void }) {
  const t = useT(syncMessages);
  if (!peers.length) {
    return (
      <div className="empty">
        <Illustration name="generic" />
        <p className="empty-title">{t("noPeers")}</p>
        <p>{t("noPeersBody")}</p>
      </div>
    );
  }
  return (
    <ul className="sync-peers">
      {peers.map((p) => (
        <PeerCard key={p.id} peer={p} busy={busy} primary={peers.length === 1} onSharing={() => onSharing(p)} />
      ))}
    </ul>
  );
}

function PeerCard({ peer: p, busy, primary, onSharing }: { peer: PeerView; busy: boolean; primary: boolean; onSharing: () => void }) {
  const t = useT(syncMessages);
  const qc = useQueryClient();
  const applyRun = useApplyRun();
  const [previewing, setPreviewing] = useState(false);
  const remove = useMutation({
    mutationFn: () => syncRemovePeer(p.id),
    onSuccess: () => toast(t("unpaired", { name: p.name })),
    onSettled: () => void qc.invalidateQueries({ queryKey: getSyncStatusQueryKey() }),
  });
  const exp = useMutation({
    mutationFn: () => syncExportBundle({ peerId: p.id }),
    onSuccess: (run) => {
      applyRun(run);
      toast(t("writingFor", { name: p.name }));
    },
  });
  const auto = useMutation({
    mutationFn: (on: boolean) => syncSetAuto(p.id, { auto: on }),
    onSuccess: (peer) => toast(t(peer.auto ? "autoOnToast" : "autoOffToast", { name: p.name })),
    onSettled: () => void qc.invalidateQueries({ queryKey: getSyncStatusQueryKey() }),
  });
  const autoOn = auto.isPending ? !!auto.variables : p.auto;
  const last = p.lastSync;
  const error = remove.error ?? exp.error ?? auto.error;

  return (
    <li className="card sync-peer">
      <div className="card-head">
        <div className="row-main">
          <h3 className="h2">{p.name}</h3>
          <span className="mono body-sm fg2">
            {p.url.replace(/^https?:\/\//, "")}
            {p.nearby && (
              <>
                {" "}
                <Badge state="ok" className="badge-sm">
                  {t("nearbyNow")}
                </Badge>
              </>
            )}
          </span>
        </div>
        <span className="label" title={utcDateTime(p.pairedAt)}>
          {t("pairedAgo", { age: ago(p.pairedAt / 1000) })}
        </span>
      </div>

      <div className="sync-last">
        {last ? (
          <>
            <span className="status">
              <span className={`led ${last.ok ? "led-ok" : "led-crit"}`} aria-hidden="true" />
              {last.ok ? t(last.auto ? "syncedAuto" : "synced") : t(last.auto ? "failedAuto" : "failed")} ·{" "}
              <span title={utcDateTime(last.at)}>{ago(last.at / 1000)}</span>
            </span>
            <span className="body-sm fg2">{last.ok ? last.summary || t("nothingNew") : last.error}</span>
          </>
        ) : (
          <span className="status">
            <span className="led led-off" aria-hidden="true" />
            {t("neverSynced")}
          </span>
        )}
      </div>
      <p className="body-sm fg2 sync-profile-line">{profileSummary(p.profile)}</p>

      <div className="switch-row sync-auto">
        <button
          type="button"
          className="switch"
          role="switch"
          aria-checked={autoOn}
          aria-labelledby={`auto-${p.id}`}
          disabled={auto.isPending}
          onClick={() => auto.mutate(!autoOn)}
        />
        <div className="row-main">
          <span className="row-title" id={`auto-${p.id}`}>
            {t("syncAuto")}
          </span>
          <span className="row-meta body-sm fg2">
            {autoOn
              ? `${t("autoOn", { name: p.name })} ${p.lastSeen ? t("lastSeen", { age: ago(p.lastSeen / 1000) }) : t("notSeen")}`
              : t("autoOff")}
          </span>
        </div>
      </div>

      {error && (
        <Banner tone="crit" title={t("didNotWork")}>
          {error.message}
        </Banner>
      )}

      <div className="sync-peer-actions">
        <button type="button" className={`btn${primary ? " btn-primary" : ""}`} disabled={busy} onClick={() => setPreviewing(true)}>
          <Icon name="refresh" />
          {busy ? t("busy") : t("syncNow")}
        </button>
        <button type="button" className="btn" onClick={onSharing}>
          <Icon name="sliders" />
          {t("sharing")}
        </button>
        <button type="button" className="btn" disabled={busy || exp.isPending} onClick={() => exp.mutate()}>
          <Icon name="download" />
          {t("exportFor", { name: p.name })}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy || remove.isPending}
          onClick={() =>
            window.confirm(t("unpairConfirm", { name: p.name })) && remove.mutate()
          }
        >
          <Icon name="trash" />
          {t("unpair")}
        </button>
      </div>

      {previewing && <PeerPreview peer={p} busy={busy} onClose={() => setPreviewing(false)} />}
    </li>
  );
}

function PeerPreview({ peer, busy, onClose }: { peer: PeerView; busy: boolean; onClose: () => void }) {
  const t = useT(syncMessages);
  const applyRun = useApplyRun();
  const preview = useSyncPreview(peer.id, { query: { staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false } });
  const run = useMutation({
    mutationFn: (skip: string[]) => syncRun(peer.id, { skip }),
    onSuccess: (state) => {
      applyRun(state);
      onClose();
      toast(t("syncing", { name: peer.name }));
    },
  });
  return (
    <PreviewDialog
      title={t("syncWith", { name: peer.name })}
      preview={preview.data}
      loading={preview.isLoading}
      error={preview.error}
      start={t("startSync")}
      starting={run.isPending}
      startError={run.error}
      blocked={busy}
      onStart={(skip) => run.mutate(skip)}
      onClose={onClose}
    />
  );
}

/** Pairing: show a code here, or enter the other device's code. */
export function PairCard({
  code,
  hasPeers,
  onPaired,
}: {
  code: PairCode | null;
  hasPeers: boolean;
  onPaired: (p: PeerView) => void;
}) {
  const t = useT(syncMessages);
  const qc = useQueryClient();
  // the address to start the dialog with ("" : empty), null: closed
  const [entering, setEntering] = useState<string | null>(null);
  const nearby = useSyncNearby({ query: { refetchInterval: 15_000 } });
  const refresh = () => void qc.invalidateQueries({ queryKey: getSyncStatusQueryKey() });
  const show = useMutation({ mutationFn: () => syncNewCode(), onSettled: refresh });
  const close = useMutation({ mutationFn: () => syncCancelCode(), onSettled: refresh });
  const error = show.error ?? close.error;

  return (
    <article className="card">
      <div className="card-head">
        <h2 className="h2">{t("pairDevice")}</h2>
      </div>
      <p className="help">{t("pairHelp")}</p>
      {code ? (
        <CodeView code={code} onCancel={() => close.mutate()} cancelling={close.isPending} onExpired={refresh} />
      ) : (
        <div className="sync-pair-actions">
          <button type="button" className={`btn${hasPeers ? "" : " btn-primary"}`} disabled={show.isPending} onClick={() => show.mutate()}>
            <Icon name="signal" />
            {t("showCode")}
          </button>
          <button type="button" className="btn" onClick={() => setEntering("")}>
            <Icon name="edit" />
            {t("enterCode")}
          </button>
        </div>
      )}
      {error && (
        <Banner tone="crit" title={t("didNotWork")}>
          {error.message}
        </Banner>
      )}
      <Nearby list={nearby.data} onPair={(o) => setEntering(o.url)} />
      {entering !== null && (
        <EnterCodeDialog
          initialUrl={entering}
          found={nearby.data?.outposts.filter((o) => !o.paired) ?? []}
          onClose={() => setEntering(null)}
          onPaired={(p) => {
            setEntering(null);
            refresh();
            onPaired(p);
          }}
        />
      )}
    </article>
  );
}

function CodeView({ code, onCancel, cancelling, onExpired }: { code: PairCode; onCancel: () => void; cancelling: boolean; onExpired: () => void }) {
  const t = useT(syncMessages);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const left = code.expiresAt - now;
  const expired = left <= 0;
  const expiredRef = useRef(onExpired);
  expiredRef.current = onExpired;
  useEffect(() => {
    // once, when it runs out: core drops the code then
    if (expired) expiredRef.current();
  }, [expired]);

  return (
    <div className="sync-code brackets">
      <span className="label">{t("codeFor")}</span>
      <span className="sync-code-value" aria-label={code.code.split("").join(" ")}>
        {formatCode(code.code)}
      </span>
      <span className="data body-sm fg2">{left > 0 ? t("validFor", { time: countdown(left) }) : t("expired")}</span>
      <p className="body-sm fg2">
        <Rich text={t("codeHelp", { host: window.location.host })} code="code" />
      </p>
      <button type="button" className="btn" disabled={cancelling} onClick={onCancel}>
        <Icon name="close" />
        {t("cancel")}
      </button>
    </div>
  );
}

/** Other outposts heard on the network (discovery): pair with one without typing its address. */
function Nearby({ list, onPair }: { list: { discovery: string; outposts: NearbyOutpost[] } | undefined; onPair: (o: NearbyOutpost) => void }) {
  const t = useT(syncMessages);
  if (!list) return null;
  return (
    <section className="sync-nearby">
      <span className="label">{t("nearbyTitle")}</span>
      {list.discovery !== "on" ? (
        <p className="help">{t(list.discovery === "off" ? "nearbyOff" : "nearbyFailed")}</p>
      ) : list.outposts.length === 0 ? (
        <p className="help">{t("nearbyNone")}</p>
      ) : (
        <>
          <p className="help">{t("nearbyHelp")}</p>
          <ul className="list">
            {list.outposts.map((o) => (
              <li key={o.id}>
                <div className="row static">
                  <Icon name="signal" />
                  <div className="row-main">
                    <span className="row-title">{o.name}</span>
                    <span className="row-meta mono">
                      {o.url.replace(/^https?:\/\//, "")}
                      {!o.sameVersion && o.version && ` · ${t("nearbyOtherVersion", { version: o.version })}`}
                    </span>
                  </div>
                  <span className="row-actions">
                    {o.paired ? (
                      <Badge state="ok" className="badge-sm">
                        {t("nearbyPaired")}
                      </Badge>
                    ) : (
                      <button type="button" className="btn btn-sm" onClick={() => onPair(o)}>
                        {t("nearbyPair")}
                      </button>
                    )}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function EnterCodeDialog({
  initialUrl,
  found,
  onClose,
  onPaired,
}: {
  initialUrl: string;
  found: NearbyOutpost[];
  onClose: () => void;
  onPaired: (p: PeerView) => void;
}) {
  const t = useT(syncMessages);
  const [url, setUrl] = useState(initialUrl.replace(/^http:\/\//, ""));
  const [code, setCode] = useState("");
  const id = useId();
  const clean = code.replace(/[\s-]/g, "").toUpperCase();
  const pair = useMutation({
    mutationFn: () => syncAddPeer({ url: url.trim(), code: clean }),
    onSuccess: (p) => {
      toast(t("pairedToast", { name: p.name }));
      onPaired(p);
    },
  });
  return (
    <Dialog
      title={t("enterCode")}
      onClose={onClose}
      onSubmit={() => pair.mutate()}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={pair.isPending || url.trim().length < 3 || clean.length !== 8}>
            {pair.isPending ? t("pairing") : t("pair")}
          </button>
        </>
      }
    >
      <p className="help">{t("enterHelp")}</p>
      <div className="field">
        <label className="label" htmlFor={`${id}-u`}>
          {t("itsAddress")}
        </label>
        <input
          id={`${id}-u`}
          className="input mono"
          autoFocus={!initialUrl}
          required
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="10.42.0.1:8080"
          maxLength={200}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <span className="help">{t("addressHelp")}</span>
        {found.length > 0 && (
          <div className="chips" role="group" aria-label={t("nearbyPick")}>
            {found.map((o) => {
              const addr = o.url.replace(/^http:\/\//, "");
              return (
                <button key={o.id} type="button" className="chip" aria-pressed={url === addr} onClick={() => setUrl(addr)}>
                  {o.name} · {addr}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <div className="field">
        <label className="label" htmlFor={`${id}-c`}>
          {t("itsCode")}
        </label>
        <input
          id={`${id}-c`}
          className="input mono sync-code-input"
          autoFocus={!!initialUrl}
          required
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="ABCD-EFGH"
          maxLength={11}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
        <span className="help">{t("codeLength")}</span>
      </div>
      {pair.error && (
        <Banner tone="crit" title={t("notPaired")}>
          {pair.error.message}
        </Banner>
      )}
    </Dialog>
  );
}

