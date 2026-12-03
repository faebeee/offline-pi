import { syncUpdateProfile, useSyncLocal, type DatasetProfile, type PeerView, type SyncProfile } from "@outpost/api-client";
import { toast } from "@outpost/ui/outpost.js";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Dialog } from "../../app/Dialog";
import { Banner } from "../../ui/outpost";
import { datasetInfo, DATASETS, fullProfile, localItemsFor, size, type Dataset } from "./lib";
import { formatList, useT } from "../../app/i18n";
import { Rich } from "../../app/Rich";
import { syncMessages } from "./messages";

/**
 * Sharing with one paired device: per dataset Send (this device gives it)
 * and Receive (this device takes it), and for Send all of it or chosen
 * items (board kinds, Files folders, map regions, books). Supplies, notes
 * and missions have no chooser (notes and missions: each one's own share
 * switch decides).
 */
export function ProfileDialog({ peer, onClose, onSaved }: { peer: PeerView; onClose: () => void; onSaved: () => void }) {
  const t = useT(syncMessages);
  const local = useSyncLocal({ query: { staleTime: 30_000 } });
  const [profile, setProfile] = useState<SyncProfile>(() => fullProfile(peer.profile));
  const save = useMutation({
    mutationFn: () => syncUpdateProfile(peer.id, { profile }),
    onSuccess: () => {
      onSaved();
      onClose();
      toast(t("savedSharing", { name: peer.name }));
    },
  });

  const set = (d: Dataset, patch: Partial<DatasetProfile>) => setProfile((p) => ({ ...p, [d]: { ...p[d], ...patch } }));
  const emptyChoice = DATASETS.filter((d) => datasetInfo(d).items !== null && profile[d].send && profile[d].items?.length === 0);

  return (
    <Dialog
      title={t("sharingWith", { name: peer.name })}
      onClose={onClose}
      scroll
      onSubmit={() => save.mutate()}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending || emptyChoice.length > 0}>
            {t("save")}
          </button>
        </>
      }
    >
      <p className="help">
        <Rich text={t("sendReceive", { name: peer.name })} />
      </p>
      {local.error && (
        <Banner tone="cau" title={t("cantList")}>
          {local.error.message} {t("cantListBody")}
        </Banner>
      )}
      <ul className="sync-profile">
        {DATASETS.map((d) => (
          <DatasetRow
            key={d}
            dataset={d}
            value={profile[d]}
            items={localItemsFor(local.data, d)}
            loading={local.isLoading}
            onChange={(patch) => set(d, patch)}
          />
        ))}
      </ul>
      {emptyChoice.length > 0 && (
        <p className="help sync-warn">{t("chooseOne", { list: formatList(emptyChoice.map((d) => datasetInfo(d).label)) })}</p>
      )}
      {save.error && (
        <Banner tone="crit" title={t("notSaved")}>
          {save.error.message}
        </Banner>
      )}
    </Dialog>
  );
}

function DatasetRow({
  dataset,
  value,
  items,
  loading,
  onChange,
}: {
  dataset: Dataset;
  value: DatasetProfile;
  items: { id: string; label: string; bytes: number | null }[];
  loading: boolean;
  onChange: (patch: Partial<DatasetProfile>) => void;
}) {
  const t = useT(syncMessages);
  const info = datasetInfo(dataset);
  const chooser = value.send && info.items !== null;
  const chosen = new Set(value.items ?? []);
  // items chosen before that no longer exist here: keep them, but say so
  const missing = (value.items ?? []).filter((id) => !items.some((i) => i.id === id));

  const toggle = (id: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(id);
    else next.delete(id);
    onChange({ items: [...next] });
  };

  return (
    <li className="sync-profile-row">
      <div className="sync-profile-head">
        <div className="row-main">
          <span className="row-title">{info.label}</span>
          <span className="row-meta body-sm fg2">{info.hint}</span>
        </div>
        <div className="sync-profile-checks">
          <label className="check">
            <input type="checkbox" checked={value.send} onChange={(e) => onChange({ send: e.target.checked })} />
            {t("send")}
          </label>
          <label className="check">
            <input type="checkbox" checked={value.receive} onChange={(e) => onChange({ receive: e.target.checked })} />
            {t("receive")}
          </label>
        </div>
      </div>
      {chooser && (
        <div className="sync-profile-items">
          <div className="seg" role="group" aria-label={t("whatSends", { label: info.label })}>
            <button type="button" aria-pressed={value.items === null} onClick={() => onChange({ items: null })}>
              {t("all")}
            </button>
            <button
              type="button"
              aria-pressed={value.items !== null}
              disabled={!items.length && value.items === null}
              onClick={() => value.items === null && onChange({ items: [] })}
            >
              {t("chosen")}
              {value.items ? ` · ${value.items.length}` : ""}
            </button>
          </div>
          {value.items === null && !loading && !items.length && <p className="help">{t("nothingHere")}</p>}
          {value.items !== null && (
            <ul className="sync-items" aria-label={info.itemsLabel}>
              {items.map((i) => (
                <li key={i.id}>
                  <label className="check sync-item">
                    <input type="checkbox" checked={chosen.has(i.id)} onChange={(e) => toggle(i.id, e.target.checked)} />
                    <span className="sync-item-name">{i.label}</span>
                    <span className="sync-item-size data body-sm fg2">{size(i.bytes)}</span>
                  </label>
                </li>
              ))}
              {missing.map((id) => (
                <li key={id}>
                  <label className="check sync-item">
                    <input type="checkbox" checked onChange={() => toggle(id, false)} />
                    <span className="sync-item-name">{id}</span>
                    <span className="sync-item-size label">{t("gone")}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}
