import { useMapsRegions, useMapsStatus, type Region, type Waypoint } from "@outpost/api-client";
import { coords } from "@outpost/ui/outpost.js";
import { useState } from "react";
import { Banner, Icon, useThemeMode } from "../../ui/outpost";
import { isRunning, useModule } from "../modules/useModules";
import { EntryDialog, Field, listOps, SectionEmpty } from "./form";
import { KIND_INFO, KINDS, LIMITS, move, newId, type WaypointKind } from "./lib";
import { MissionMap, type Focus } from "./MissionMap";
import type { MissionDraft } from "./useMissionDraft";

type Editing = { kind: "new"; lat: number | null; lon: number | null } | { kind: "edit"; waypoint: Waypoint };

/**
 * The map section: the offline map with the waypoints (when Maps runs and
 * has its data), the route switch and the waypoint list. Without the map
 * the list still works, with coordinates typed in.
 */
export function Waypoints({ m }: { m: MissionDraft }) {
  const ops = listOps(m, "waypointList", "Waypoint");
  const list = m.draft.waypointList;
  const full = list.length >= LIMITS.waypoints;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const map = useMapState();

  const addAt = (lat: number | null, lon: number | null) => {
    if (!full) setEditing({ kind: "new", lat, lon });
  };
  const open = (id: string) => {
    const w = list.find((x) => x.id === id);
    if (w) {
      setSelected(id);
      setEditing({ kind: "edit", waypoint: w });
    }
  };

  return (
    <div className="mission-section">
      {map.state === "ready" ? (
        <>
          <MissionMap
            regions={map.regions}
            theme={map.theme}
            waypoints={list}
            route={m.draft.route}
            focus={focus}
            selected={selected}
            onAdd={(lat, lon) => addAt(lat, lon)}
            onSelect={open}
            onMove={(id, lat, lon) => ops.patch(id, { lat, lon })}
          />
          <p className="help">
            {full
              ? `A mission holds at most ${LIMITS.waypoints} waypoints.`
              : "Tap the map to add a waypoint there. Drag a marker to move it."}
            {map.regions.length === 0 && " No map region is downloaded yet: add one on the Maps screen to see the land."}
          </p>
        </>
      ) : (
        <Banner tone="info" title={map.title}>
          {map.body} Waypoints can still be added with their coordinates.
        </Banner>
      )}

      <div className="switch-row mission-route">
        <div className="row-main">
          <span className="row-title" id="mission-route-label">
            Route
          </span>
          <span className="row-meta body-sm fg2 mission-wrap">Draw a line through the waypoints in list order.</span>
        </div>
        <button
          type="button"
          className="switch"
          role="switch"
          aria-checked={m.draft.route}
          aria-labelledby="mission-route-label"
          onClick={() => m.change({ route: !m.draft.route })}
        />
      </div>

      <div className="mission-list-head">
        <h3 className="label">Waypoints · {list.length}</h3>
        <button type="button" className="btn btn-sm" disabled={full} onClick={() => addAt(null, null)}>
          <Icon name="plus" />
          Add waypoint
        </button>
      </div>

      {list.length === 0 ? (
        <SectionEmpty icon="waypoint" title="No waypoints yet">
          {map.state === "ready"
            ? "Tap the map where the team meets, camps, finds water or must take care."
            : "Add the places of the mission with their coordinates."}
        </SectionEmpty>
      ) : (
        <ol className="list mission-wps">
          {list.map((w, i) => (
            <li key={w.id} className="row-actions">
              <button type="button" className="row" aria-current={w.id === selected || undefined} onClick={() => open(w.id)}>
                <span className={`mission-wp-mk is-${w.kind}`} aria-hidden="true">
                  {KIND_INFO[w.kind].letter}
                </span>
                <span className="row-main">
                  <span className="row-title">
                    {m.draft.route && <span className="data fg2">{i + 1} · </span>}
                    {w.name}
                  </span>
                  <span className="row-meta">
                    {KIND_INFO[w.kind].label} · {coords(w.lat, w.lon)}
                  </span>
                  {w.note && <span className="body-sm fg2 mission-excerpt">{w.note}</span>}
                </span>
              </button>
              <span className="mission-row-tools">
                <button
                  type="button"
                  className="btn btn-icon mission-up"
                  aria-label={`Move ${w.name} up`}
                  disabled={i === 0}
                  onClick={() => ops.replace(move(list, i, -1))}
                >
                  <Icon name="chevron" />
                </button>
                <button
                  type="button"
                  className="btn btn-icon mission-down"
                  aria-label={`Move ${w.name} down`}
                  disabled={i === list.length - 1}
                  onClick={() => ops.replace(move(list, i, 1))}
                >
                  <Icon name="chevron" />
                </button>
                {map.state === "ready" && (
                  <button
                    type="button"
                    className="btn btn-icon"
                    aria-label={`Show ${w.name} on the map`}
                    onClick={() => {
                      setSelected(w.id);
                      setFocus({ lat: w.lat, lon: w.lon, at: Date.now() });
                    }}
                  >
                    <Icon name="locate" />
                  </button>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}

      {editing && (
        <WaypointDialog
          key={editing.kind === "edit" ? editing.waypoint.id : "new"}
          editing={editing}
          onSave={(w) => ops.save(w)}
          onDelete={editing.kind === "edit" ? () => ops.remove(editing.waypoint.id) : undefined}
          onClose={() => {
            setEditing(null);
            setSelected(null);
          }}
        />
      )}
    </div>
  );
}

export type MapState =
  | { state: "ready"; regions: Region[]; theme: "dark" | "light" }
  | { state: "none"; title: string; body: string };

/** Whether the offline map can be shown: Maps installed, running, set up and its regions loaded. */
export function useMapState(): MapState {
  const mod = useModule("maps");
  const running = isRunning(mod);
  const theme = useThemeMode();
  const regions = useMapsRegions({ query: { enabled: running } });
  const status = useMapsStatus({ query: { enabled: running } });
  if (!mod || !mod.installed) return { state: "none", title: "No map here", body: "The Maps module is not installed." };
  if (!running) return { state: "none", title: "Map not available", body: "Maps is not running; an admin can start it on the Maps screen." };
  if (regions.error || status.error) {
    return { state: "none", title: "Map not available", body: `The map server did not answer (${(regions.error ?? status.error)?.message}).` };
  }
  if (!regions.data || !status.data) return { state: "none", title: "Loading the map", body: "Reading the map regions." };
  if (!status.data.ready) return { state: "none", title: "Map not set up", body: "Maps is not set up yet; finish it on the Maps screen." };
  return { state: "ready", regions: regions.data.regions, theme };
}

const parseCoord = (v: string, limit: number): number | null => {
  const n = Number(v.trim().replace(",", "."));
  return v.trim() !== "" && Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
};

function WaypointDialog({
  editing,
  onSave,
  onDelete,
  onClose,
}: {
  editing: Editing;
  onSave: (w: Waypoint) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const w = editing.kind === "edit" ? editing.waypoint : null;
  const startLat = w ? w.lat : editing.kind === "new" ? editing.lat : null;
  const startLon = w ? w.lon : editing.kind === "new" ? editing.lon : null;
  const [name, setName] = useState(w?.name ?? "");
  const [kind, setKind] = useState<WaypointKind>(w?.kind ?? "meeting");
  const [note, setNote] = useState(w?.note ?? "");
  const [lat, setLat] = useState(startLat === null ? "" : startLat.toFixed(5));
  const [lon, setLon] = useState(startLon === null ? "" : startLon.toFixed(5));
  const latN = parseCoord(lat, 90);
  const lonN = parseCoord(lon, 180);
  const valid = !!name.trim() && latN !== null && lonN !== null;

  return (
    <EntryDialog
      title={w ? "Edit waypoint" : "New waypoint"}
      saveLabel={w ? "Save waypoint" : "Add waypoint"}
      valid={valid}
      onClose={onClose}
      onDelete={onDelete}
      onSave={() =>
        latN !== null &&
        lonN !== null &&
        onSave({ id: w?.id ?? newId(), name: name.trim(), kind, note: note.trim(), lat: latN, lon: lonN })
      }
    >
      {latN !== null && lonN !== null && <p className="label">{coords(latN, lonN)}</p>}
      <Field label="Name">
        {(id) => (
          <input
            id={id}
            className="input"
            maxLength={80}
            autoComplete="off"
            autoFocus
            required
            placeholder="Bridge at the river"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Field>
      <Field label="Kind">
        {(id) => (
          <select id={id} className="select" value={kind} onChange={(e) => setKind(e.target.value as WaypointKind)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {KIND_INFO[k].label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="mission-pair">
        <Field label="Latitude" error={lat.trim() && latN === null ? "Between -90 and 90." : null}>
          {(id) => (
            <input
              id={id}
              className="input mono"
              inputMode="decimal"
              autoComplete="off"
              placeholder="47.37690"
              aria-invalid={(lat.trim() && latN === null) || undefined}
              value={lat}
              onChange={(e) => setLat(e.target.value)}
            />
          )}
        </Field>
        <Field label="Longitude" error={lon.trim() && lonN === null ? "Between -180 and 180." : null}>
          {(id) => (
            <input
              id={id}
              className="input mono"
              inputMode="decimal"
              autoComplete="off"
              placeholder="8.54170"
              aria-invalid={(lon.trim() && lonN === null) || undefined}
              value={lon}
              onChange={(e) => setLon(e.target.value)}
            />
          )}
        </Field>
      </div>
      <p className="help">Decimal degrees; south and west are negative.</p>
      <Field label="Note">
        {(id) => (
          <textarea id={id} className="textarea" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        )}
      </Field>
    </EntryDialog>
  );
}
