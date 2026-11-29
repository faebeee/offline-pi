import {
  getSyncStatusQueryKey,
  syncAddPeer,
  syncCancelCode,
  syncExportBundle,
  syncNewCode,
  syncRemovePeer,
  syncRun,
  syncSetAuto,
  useSyncPreview,
  type PairCode,
  type PeerView,
} from "@outpost/api-client";
import { ago, toast, utcDateTime } from "@outpost/ui/outpost.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { Dialog } from "../../app/Dialog";
import { Banner, Icon, Illustration } from "../../ui/outpost";
import { countdown, formatCode, profileSummary } from "./lib";
import { PreviewDialog } from "./PreviewDialog";
import { useApplyRun } from "./useSyncLive";

/** The paired devices, one card each, or the empty state. */
export function Peers({ peers, busy, onSharing }: { peers: PeerView[]; busy: boolean; onSharing: (p: PeerView) => void }) {
  if (!peers.length) {
    return (
      <div className="empty">
        <Illustration name="generic" />
        <p className="empty-title">No paired devices</p>
        <p>Pair this outpost with another one below. Then choose what each side shares and sync whenever they are on the same network.</p>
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
  const qc = useQueryClient();
  const applyRun = useApplyRun();
  const [previewing, setPreviewing] = useState(false);
  const remove = useMutation({
    mutationFn: () => syncRemovePeer(p.id),
    onSuccess: () => toast(`${p.name} unpaired.`),
    onSettled: () => void qc.invalidateQueries({ queryKey: getSyncStatusQueryKey() }),
  });
  const exp = useMutation({
    mutationFn: () => syncExportBundle({ peerId: p.id }),
    onSuccess: (run) => {
      applyRun(run);
      toast(`Writing a bundle for ${p.name} into Files.`);
    },
  });
  const auto = useMutation({
    mutationFn: (on: boolean) => syncSetAuto(p.id, { auto: on }),
    onSuccess: (peer) => toast(peer.auto ? `Syncs with ${p.name} automatically when they see each other.` : `Syncs with ${p.name} only when you press Sync now.`),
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
          <span className="mono body-sm fg2">{p.url.replace(/^https?:\/\//, "")}</span>
        </div>
        <span className="label" title={utcDateTime(p.pairedAt)}>
          Paired {ago(p.pairedAt / 1000)}
        </span>
      </div>

      <div className="sync-last">
        {last ? (
          <>
            <span className="status">
              <span className={`led ${last.ok ? "led-ok" : "led-crit"}`} aria-hidden="true" />
              {last.ok ? "Synced" : "Failed"}
              {last.auto ? " automatically" : ""} · <span title={utcDateTime(last.at)}>{ago(last.at / 1000)}</span>
            </span>
            <span className="body-sm fg2">{last.ok ? last.summary || "Nothing new." : last.error}</span>
          </>
        ) : (
          <span className="status">
            <span className="led led-off" aria-hidden="true" />
            Never synced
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
            Sync automatically
          </span>
          <span className="row-meta body-sm fg2">
            {autoOn
              ? `As soon as ${p.name} is in reach, and every 15 minutes while it stays.${p.lastSeen ? ` Last seen ${ago(p.lastSeen / 1000)}.` : " Not seen yet."}`
              : "Off: data is only exchanged when someone presses Sync now."}
          </span>
        </div>
      </div>

      {error && (
        <Banner tone="crit" title="Did not work">
          {error.message}
        </Banner>
      )}

      <div className="sync-peer-actions">
        <button type="button" className={`btn${primary ? " btn-primary" : ""}`} disabled={busy} onClick={() => setPreviewing(true)}>
          <Icon name="refresh" />
          {busy ? "Busy · a run is going" : "Sync now"}
        </button>
        <button type="button" className="btn" onClick={onSharing}>
          <Icon name="sliders" />
          Sharing
        </button>
        <button type="button" className="btn" disabled={busy || exp.isPending} onClick={() => exp.mutate()}>
          <Icon name="download" />
          Export for {p.name}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy || remove.isPending}
          onClick={() =>
            window.confirm(`Unpair ${p.name}? Nothing is deleted, but syncing with it stops until you pair again. ${p.name} keeps its entry until it unpairs too.`) &&
            remove.mutate()
          }
        >
          <Icon name="trash" />
          Unpair
        </button>
      </div>

      {previewing && <PeerPreview peer={p} busy={busy} onClose={() => setPreviewing(false)} />}
    </li>
  );
}

function PeerPreview({ peer, busy, onClose }: { peer: PeerView; busy: boolean; onClose: () => void }) {
  const applyRun = useApplyRun();
  const preview = useSyncPreview(peer.id, { query: { staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false } });
  const run = useMutation({
    mutationFn: (skip: string[]) => syncRun(peer.id, { skip }),
    onSuccess: (state) => {
      applyRun(state);
      onClose();
      toast(`Syncing with ${peer.name}.`);
    },
  });
  return (
    <PreviewDialog
      title={`Sync with ${peer.name}`}
      preview={preview.data}
      loading={preview.isLoading}
      error={preview.error}
      start="Start sync"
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
  const qc = useQueryClient();
  const [entering, setEntering] = useState(false);
  const refresh = () => void qc.invalidateQueries({ queryKey: getSyncStatusQueryKey() });
  const show = useMutation({ mutationFn: () => syncNewCode(), onSettled: refresh });
  const close = useMutation({ mutationFn: () => syncCancelCode(), onSettled: refresh });
  const error = show.error ?? close.error;

  return (
    <article className="card">
      <div className="card-head">
        <h2 className="h2">Pair a device</h2>
      </div>
      <p className="help">
        Pairing lets two outposts trust each other once, so they can sync over the network. One shows a code, the other
        enters it.
      </p>
      {code ? (
        <CodeView code={code} onCancel={() => close.mutate()} cancelling={close.isPending} onExpired={refresh} />
      ) : (
        <div className="sync-pair-actions">
          <button type="button" className={`btn${hasPeers ? "" : " btn-primary"}`} disabled={show.isPending} onClick={() => show.mutate()}>
            <Icon name="signal" />
            Show a code
          </button>
          <button type="button" className="btn" onClick={() => setEntering(true)}>
            <Icon name="edit" />
            Enter a code
          </button>
        </div>
      )}
      {error && (
        <Banner tone="crit" title="Did not work">
          {error.message}
        </Banner>
      )}
      {entering && (
        <EnterCodeDialog
          onClose={() => setEntering(false)}
          onPaired={(p) => {
            setEntering(false);
            refresh();
            onPaired(p);
          }}
        />
      )}
    </article>
  );
}

function CodeView({ code, onCancel, cancelling, onExpired }: { code: PairCode; onCancel: () => void; cancelling: boolean; onExpired: () => void }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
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
      <span className="label">Code for the other device</span>
      <span className="sync-code-value" aria-label={code.code.split("").join(" ")}>
        {formatCode(code.code)}
      </span>
      <span className="data body-sm fg2">{left > 0 ? `Valid for ${countdown(left)} · one use` : "Expired"}</span>
      <p className="body-sm fg2">
        On the other outpost open Sync, choose <b>Enter a code</b> and type this device's address{" "}
        <code>{window.location.host}</code> and the code.
      </p>
      <button type="button" className="btn" disabled={cancelling} onClick={onCancel}>
        <Icon name="close" />
        Cancel
      </button>
    </div>
  );
}

function EnterCodeDialog({ onClose, onPaired }: { onClose: () => void; onPaired: (p: PeerView) => void }) {
  const [url, setUrl] = useState("");
  const [code, setCode] = useState("");
  const id = useId();
  const clean = code.replace(/[\s-]/g, "").toUpperCase();
  const pair = useMutation({
    mutationFn: () => syncAddPeer({ url: url.trim(), code: clean }),
    onSuccess: (p) => {
      toast(`Paired with ${p.name}. Choose what you share.`);
      onPaired(p);
    },
  });
  return (
    <Dialog
      title="Enter a code"
      onClose={onClose}
      onSubmit={() => pair.mutate()}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={pair.isPending || url.trim().length < 3 || clean.length !== 8}>
            {pair.isPending ? "Pairing…" : "Pair"}
          </button>
        </>
      }
    >
      <p className="help">On the other outpost open Sync and choose Show a code. It also shows its address.</p>
      <div className="field">
        <label className="label" htmlFor={`${id}-u`}>
          Its address
        </label>
        <input
          id={`${id}-u`}
          className="input mono"
          autoFocus
          required
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder="10.42.0.1:8080"
          maxLength={200}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <span className="help">An IP address or name, with the port if it is not 80.</span>
      </div>
      <div className="field">
        <label className="label" htmlFor={`${id}-c`}>
          Its code
        </label>
        <input
          id={`${id}-c`}
          className="input mono sync-code-input"
          required
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="ABCD-EFGH"
          maxLength={11}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
        <span className="help">8 letters and digits, valid for 10 minutes.</span>
      </div>
      {pair.error && (
        <Banner tone="crit" title="Not paired">
          {pair.error.message}
        </Banner>
      )}
    </Dialog>
  );
}

