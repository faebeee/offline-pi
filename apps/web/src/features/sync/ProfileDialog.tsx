import { syncUpdateProfile, useSyncLocal, type DatasetProfile, type PeerView, type SyncProfile } from "@outpost/api-client";
import { toast } from "@outpost/ui/outpost.js";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Dialog } from "../../app/Dialog";
import { Banner } from "../../ui/outpost";
import { DATASET_INFO, DATASETS, fullProfile, localItemsFor, size, type Dataset } from "./lib";

/**
 * Sharing with one paired device: per dataset Send (this device gives it)
 * and Receive (this device takes it), and for Send all of it or chosen
 * items (board kinds, Files folders, map regions, books). Supplies, notes
 * and missions have no chooser (notes and missions: each one's own share
 * switch decides).
 */
export function ProfileDialog({ peer, onClose, onSaved }: { peer: PeerView; onClose: () => void; onSaved: () => void }) {
  const local = useSyncLocal({ query: { staleTime: 30_000 } });
  const [profile, setProfile] = useState<SyncProfile>(() => fullProfile(peer.profile));
  const save = useMutation({
    mutationFn: () => syncUpdateProfile(peer.id, { profile }),
    onSuccess: () => {
      onSaved();
      onClose();
      toast(`Sharing with ${peer.name} saved.`);
    },
  });

  const set = (d: Dataset, patch: Partial<DatasetProfile>) => setProfile((p) => ({ ...p, [d]: { ...p[d], ...patch } }));
  const emptyChoice = DATASETS.filter((d) => DATASET_INFO[d].items !== null && profile[d].send && profile[d].items?.length === 0);

  return (
    <Dialog
      title={`Sharing with ${peer.name}`}
      onClose={onClose}
      scroll
      onSubmit={() => save.mutate()}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending || emptyChoice.length > 0}>
            Save
          </button>
        </>
      }
    >
      <p className="help">
        <b>Send</b>: this device gives it to {peer.name}. <b>Receive</b>: this device takes it from {peer.name}. The other
        device decides the same for its side.
      </p>
      {local.error && (
        <Banner tone="cau" title="Could not list what is here">
          {local.error.message} Choosing single items is not possible until it loads.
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
        <p className="help sync-warn">
          Choose at least one item for {emptyChoice.map((d) => DATASET_INFO[d].label).join(", ")}, or send all of it.
        </p>
      )}
      {save.error && (
        <Banner tone="crit" title="Not saved">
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
  const info = DATASET_INFO[dataset];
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
            Send
          </label>
          <label className="check">
            <input type="checkbox" checked={value.receive} onChange={(e) => onChange({ receive: e.target.checked })} />
            Receive
          </label>
        </div>
      </div>
      {chooser && (
        <div className="sync-profile-items">
          <div className="seg" role="group" aria-label={`What ${info.label} sends`}>
            <button type="button" aria-pressed={value.items === null} onClick={() => onChange({ items: null })}>
              All
            </button>
            <button
              type="button"
              aria-pressed={value.items !== null}
              disabled={!items.length && value.items === null}
              onClick={() => value.items === null && onChange({ items: [] })}
            >
              Chosen{value.items ? ` · ${value.items.length}` : ""}
            </button>
          </div>
          {value.items === null && !loading && !items.length && <p className="help">Nothing here yet.</p>}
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
                    <span className="sync-item-size label">Not here any more</span>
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
