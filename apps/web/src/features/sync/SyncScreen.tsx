import { getSyncStatusQueryKey, syncRename, type PeerView, type SyncInstance } from "@outpost/api-client";
import { toast } from "@outpost/ui/outpost.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PromptDialog } from "../../app/Dialog";
import { Screen } from "../../app/Screen";
import { Banner, Icon } from "../../ui/outpost";
import { Bundles } from "./Bundles";
import { isRunning, runTitle, shortId } from "./lib";
import { PairCard, Peers } from "./Peers";
import { ProfileDialog } from "./ProfileDialog";
import { RunPanel } from "./RunPanel";
import { useSyncLive } from "./useSyncLive";
import "./sync.css";
import { useT } from "../../app/i18n";
import { moduleMessages } from "../modules/messages";
import { syncMessages } from "./messages";

/** Sync: share board, supplies, files, maps and books with other outposts (admins only). */
export function SyncScreen() {
  const t = useT(syncMessages);
  const title = useT(moduleMessages)("label.sync");
  const qc = useQueryClient();
  const status = useSyncLive();
  const [sharing, setSharing] = useState<PeerView | null>(null);
  const data = status.data;
  const run = data?.run ?? null;
  const busy = isRunning(run);
  const refresh = () => void qc.invalidateQueries({ queryKey: getSyncStatusQueryKey() });

  const context = data
    ? [
        data.instance.name,
        t("paired", { count: data.peers.length }),
        busy && run ? `${runTitle(run)} · ${run.stage}` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  // the dialog follows the latest copy of the peer (a sync may change it)
  const sharingPeer = sharing ? (data?.peers.find((p) => p.id === sharing.id) ?? sharing) : null;

  return (
    <Screen module="sync" title={title} context={context}>
      <div className="sync vstack">
        {status.error && (
          <Banner tone="crit" title={t("loadFailed")}>
            {status.error.message}
          </Banner>
        )}
        {data && (
          <>
            <ThisDevice instance={data.instance} />
            {run && <RunPanel run={run} />}
            <section className="sync-section" aria-labelledby="sync-peers">
              <div className="sync-section-head">
                <h2 className="h2" id="sync-peers">
                  {t("pairedDevices")} <span className="fg3">· {data.peers.length}</span>
                </h2>
              </div>
              <Peers peers={data.peers} busy={busy} onSharing={setSharing} />
            </section>
            <PairCard code={data.pairCode} hasPeers={data.peers.length > 0} onPaired={setSharing} />
            <Bundles busy={busy} />
          </>
        )}
      </div>
      {sharingPeer && <ProfileDialog peer={sharingPeer} onClose={() => setSharing(null)} onSaved={refresh} />}
    </Screen>
  );
}

function ThisDevice({ instance }: { instance: SyncInstance }) {
  const t = useT(syncMessages);
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const rename = useMutation({
    mutationFn: (name: string) => syncRename({ name }),
    onSuccess: (i) => {
      setEditing(false);
      toast(t("renamed", { name: i.name }));
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: getSyncStatusQueryKey() }),
  });
  return (
    <article className="card">
      <div className="card-head">
        <div className="row-main">
          <span className="label">{t("thisDevice")}</span>
          <h2 className="h2">{instance.name}</h2>
        </div>
        <button type="button" className="btn btn-icon" aria-label={t("renameThis")} title={t("rename")} onClick={() => setEditing(true)}>
          <Icon name="edit" />
        </button>
      </div>
      <dl className="kv">
        <dt>ID</dt>
        <dd title={instance.id}>{shortId(instance.id)}</dd>
        <dt>{t("address")}</dt>
        <dd>{window.location.host}</dd>
      </dl>
      <p className="help">{t("nameHelp")}</p>
      {editing && (
        <PromptDialog
          title={t("renameThis")}
          label={t("name")}
          initial={instance.name}
          confirm={t("rename")}
          maxLength={40}
          busy={rename.isPending}
          error={rename.error?.message}
          onDone={(name) => (name === null ? setEditing(false) : rename.mutate(name))}
        />
      )}
    </article>
  );
}
