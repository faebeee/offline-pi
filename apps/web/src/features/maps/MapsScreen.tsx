import {
  getMapsPartialDownloadsQueryKey,
  getMapsRegionsQueryKey,
  getMapsStatusQueryKey,
  mapsDeleteRegion,
  useMapsPartialDownloads,
  useMapsRegions,
  useMapsStatus,
  type Job,
  type PlaceCandidate,
  type Poi,
  type Region,
  type RegionsResponse,
} from "@outpost/api-client";
import { coords, toast } from "@outpost/ui/outpost.js";
import { bytes } from "../../app/format";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { getMissionsWaypointsQueryKey, useMissionsWaypoints } from "@outpost/api-client";
import { useSocketEvent } from "../../app/realtime";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LngLatBounds, type Map as MapLibreMap } from "../../app/maplibre";
import { Screen } from "../../app/Screen";
import { useMe } from "../../app/auth";
import { Banner, HoldButton, Icon, Illustration, useThemeMode } from "../../ui/outpost";
import { ModuleGate } from "../modules/ModuleGate";
import { isRunning, useModule } from "../modules/useModules";
import { AddRegion, JobBadge } from "./AddRegion";
import { JobView } from "./JobView";
import { formatBuild, isJobFinished, pmtilesUrl, toBbox, type Bbox } from "./lib";
import { MapView, type Cursor, type Fix, type RegionFocus } from "./MapView";
import { PartialDownloads } from "./PartialDownloads";
import "./maps.css";
import { formatNumber, useT, type T } from "../../app/i18n";
import { mapsMessages } from "./messages";

type MT = T<(typeof mapsMessages)["en"]>;
import { PoiDialog, type PoiDraft } from "./PoiDialog";
import { SetupGate } from "./SetupGate";
import { useJob } from "./useJob";
import { usePois } from "./usePois";

/** Side panel next to the map from this width; a bottom sheet below it. */
const WIDE = "(min-width: 720px)";

type PanelView = "regions" | "places" | "add";

/**
 * Offline maps: the downloaded regions on one map, saved places and the
 * add-region flow (search, detail level, estimate, confirm, progress).
 */
const SHOW_MISSIONS_KEY = "outpost-maps-missions";
function readShowMissions(): boolean {
  try {
    return localStorage.getItem(SHOW_MISSIONS_KEY) !== "0";
  } catch {
    return true;
  }
}

export function MapsScreen({ place }: { place?: string } = {}) {
  const t = useT(mapsMessages);
  const qc = useQueryClient();
  const theme = useThemeMode();
  const running = isRunning(useModule("maps"));

  const regionsQuery = useMapsRegions({ query: { enabled: running } });
  const partialsQuery = useMapsPartialDownloads({ query: { enabled: running } });
  const statusQuery = useMapsStatus({ query: { enabled: running } });
  const regions = regionsQuery.data?.regions ?? null;
  const status = statusQuery.data ?? null;
  const error = regionsQuery.error ?? statusQuery.error;

  const [cursor, setCursor] = useState<Cursor | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [view, setView] = useState<PanelView>("regions");
  const [panelOpen, setPanelOpen] = useState(() => window.matchMedia(WIDE).matches);
  const [preview, setPreview] = useState<PlaceCandidate | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const { isAdmin } = useMe();
  const [regionError, setRegionError] = useState<string | null>(null);
  // Every region renders at once, so the panel only frames one; it does not
  // select one. The timestamp lets the same row be clicked twice.
  const [regionFocus, setRegionFocus] = useState<RegionFocus | null>(null);

  // --- the waypoints of open missions (a layer, on by default, remembered per browser) ---
  const navigate = useNavigate();
  const [showMissions, setShowMissions] = useState(readShowMissions);
  const missionWaypoints = useMissionsWaypoints({ query: { enabled: running && showMissions, staleTime: 60_000 } });
  useSocketEvent("/missions", "changed", () => void qc.invalidateQueries({ queryKey: getMissionsWaypointsQueryKey() }));
  const toggleMissions = () => {
    const next = !showMissions;
    setShowMissions(next);
    try {
      localStorage.setItem(SHOW_MISSIONS_KEY, next ? "1" : "0");
    } catch {
      /* storage unavailable: the choice lasts until the page is left */
    }
  };

  // --- points of interest ---
  const pois = usePois(running);
  const [bounds, setBounds] = useState<Bbox | null>(null);
  const [poiDraft, setPoiDraft] = useState<PoiDraft | null>(null);
  const [selectedPoi, setSelectedPoi] = useState<string | null>(null);
  const [poiFocus, setPoiFocus] = useState<{ lat: number; lon: number } | null>(null);

  const panelView = view;

  const refresh = useCallback(async () => {
    await Promise.all([
      qc.refetchQueries({ queryKey: getMapsRegionsQueryKey() }),
      qc.refetchQueries({ queryKey: getMapsStatusQueryKey() }),
      qc.refetchQueries({ queryKey: getMapsPartialDownloadsQueryKey() }),
    ]);
    return qc.getQueryData<RegionsResponse>(getMapsRegionsQueryKey())?.regions ?? [];
  }, [qc]);

  const onJobFinished = useCallback(
    (job: Job) => {
      void refresh().then((next) => {
        // Jump to whatever was just downloaded.
        if (job.type === "download" && job.state === "done" && job.region) {
          const added = next.find((r) => r.name === job.region?.name);
          if (added) setRegionFocus({ bbox: toBbox(added.bbox), at: Date.now() });
          setView("regions");
          setPreview(null);
          toast(t("cachedToast", { label: job.region.label }));
        } else if (job.type === "import" && job.state === "done") {
          // a region copied from another outpost by sync
          toast(t("arrivedToast", { label: job.region?.label ?? t("aRegion") }));
        }
      });
    },
    [refresh, t],
  );

  const { job, track } = useJob(running, onJobFinished);

  const downloading = !!job && (job.type === "download" || job.type === "import") && !isJobFinished(job);
  const totalBytes = regions?.reduce((sum, r) => sum + r.bytes, 0) ?? 0;


  async function remove(region: Region) {
    setPendingDelete(null);
    setRegionError(null);
    try {
      await mapsDeleteRegion(region.name);
      await refresh();
      toast(t("deletedToast", { label: region.label }));
    } catch (err) {
      setRegionError((err as Error).message);
    }
  }

  // POIs are global, so the panel shows the ones inside the current viewport.
  const visiblePois = useMemo(() => {
    if (!bounds) return pois.pois;
    const [minLon, minLat, maxLon, maxLat] = bounds;
    return pois.pois.filter((p) => p.lat >= minLat && p.lat <= maxLat && p.lon >= minLon && p.lon <= maxLon);
  }, [pois.pois, bounds]);

  const onPoiCreate = useCallback((lat: number, lon: number) => {
    setPoiDraft({ kind: "create", lat, lon });
  }, []);

  const { update: updatePoi } = pois;
  const onPoiMove = useCallback(
    (id: string, lat: number, lon: number) => {
      void updatePoi(id, { lat, lon });
    },
    [updatePoi],
  );

  // Clicking a marker opens its editor; the dialog is the only place to edit.
  const onPoiSelect = useCallback(
    (id: string) => {
      setSelectedPoi(id);
      const poi = pois.pois.find((p) => p.id === id);
      if (poi) setPoiDraft((draft) => draft ?? { kind: "edit", poi });
    },
    [pois.pois],
  );

  const openPoi = useCallback((poi: Poi) => {
    setSelectedPoi(poi.id);
    setPoiFocus({ lat: poi.lat, lon: poi.lon });
    setPoiDraft({ kind: "edit", poi });
  }, []);

  // ?place=<id> (the overall search): select it, centre the map on it and
  // show it in the places list, then drop the parameter so it can be
  // asked for again
  useEffect(() => {
    if (!place) return;
    const poi = pois.pois.find((p) => p.id === place);
    if (!poi) return;
    setSelectedPoi(poi.id);
    setPoiFocus({ lat: poi.lat, lon: poi.lon });
    setView("places");
    setPanelOpen(true);
    void navigate({ to: "/maps", search: {}, replace: true });
  }, [place, pois.pois, navigate]);

  const closeAdd = useCallback(() => {
    setView("regions");
    setPreview(null);
  }, []);

  // ------------------------------------------------------------- body ---

  let body: ReactNode;
  let bleed = false;
  let title = t("offlineMap");

  if (error && !regions) {
    title = t("notConnected");
    body = (
      <Banner
        tone="crit"
        title={t("unreachable")}
        action={
          <button type="button" className="btn" onClick={() => void refresh()}>
            <Icon name="refresh" />
            {t("retry")}
          </button>
        }
      >
        {error.message}. {t("checkModule")}
      </Banner>
    );
  } else if (!regions || !status) {
    body = (
      <div className="empty">
        <Icon name="map" />
        <p className="empty-title">{t("loading")}</p>
        <p>{t("readingRegions")}</p>
      </div>
    );
  } else if (!status.ready) {
    title = t("setup");
    body = <SetupGate status={status} job={job} onJobStarted={track} />;
  } else {
    bleed = true;
    const showPanel = panelOpen || regions.length === 0;
    const center = bounds ? { lat: (bounds[1] + bounds[3]) / 2, lon: (bounds[0] + bounds[2]) / 2 } : null;

    body = (
      <div className={`map-stage${showPanel ? " is-open" : ""}`}>
        <aside id="maps-panel" className="map-panel" aria-label={t("regionsAndPlaces")} hidden={!showPanel}>
          {panelView === "add" ? (
            <AddRegion
              job={job}
              onJobStarted={track}
              onJobDismissed={() => track(null)}
              onPreview={setPreview}
              onClose={closeAdd}
            />
          ) : (
            <>
              <div className="map-panel-head is-tabs">
                <div className="tabs" role="tablist" aria-label={t("panel")}>
                  <button
                    type="button"
                    role="tab"
                    className="tab"
                    id="tab-regions"
                    aria-controls="tabpanel-regions"
                    aria-selected={panelView === "regions"}
                    onClick={() => setView("regions")}
                  >
                    {t("regionsTab", { count: regions.length })}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className="tab"
                    id="tab-places"
                    aria-controls="tabpanel-places"
                    aria-selected={panelView === "places"}
                    onClick={() => setView("places")}
                  >
                    {t("placesTab", { count: pois.pois.length })}
                  </button>
                </div>
                {regions.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-icon"
                    aria-label={t("hidePanel")}
                    onClick={() => setPanelOpen(false)}
                  >
                    <Icon name="close" />
                  </button>
                )}
              </div>

              {panelView === "regions" ? (
                <div className="map-panel-body" role="tabpanel" id="tabpanel-regions" aria-labelledby="tab-regions">
                  {downloading && job && (
                    <div className="card brackets">
                      <div className="card-head">
                        <span className="label">{job.region?.label ?? (job.type === "import" ? t("import") : t("download"))}</span>
                        <JobBadge job={job} />
                      </div>
                      <JobView job={job} />
                      {job.type === "import" ? (
                        <p className="help">{t("copiedBySync")}</p>
                      ) : (
                        <button type="button" className="btn btn-block" onClick={() => setView("add")}>
                          {t("openDownload")}
                        </button>
                      )}
                    </div>
                  )}

                  <PartialDownloads
                    downloads={partialsQuery.data?.downloads ?? []}
                    busy={!!job && !isJobFinished(job)}
                    onResumed={track}
                    onChanged={() => void qc.refetchQueries({ queryKey: getMapsPartialDownloadsQueryKey() })}
                  />

                  {regionError && (
                    <Banner tone="crit" title={t("cantDelete")}>
                      {regionError}
                    </Banner>
                  )}

                  {regions.length === 0 ? (
                    <div className="empty">
                      <Illustration name="maps" />
                      <p className="empty-title">{t("noRegions")}</p>
                      <p>{t("noRegionsBody")}</p>
                    </div>
                  ) : (
                    <>
                      <p className="label">{t("onDisk", { count: regions.length, size: bytes(totalBytes) })}</p>
                      <ul className="list">
                        {regions.map((r) => (
                          <RegionRow
                            key={r.name}
                            t={t}
                            region={r}
                            confirming={pendingDelete === r.name}
                            onFocus={() => setRegionFocus({ bbox: toBbox(r.bbox), at: Date.now() })}
                            canDelete={isAdmin}
                            onAskDelete={() => setPendingDelete(pendingDelete === r.name ? null : r.name)}
                            onDelete={() => void remove(r)}
                          />
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              ) : (
                <div className="map-panel-body" role="tabpanel" id="tabpanel-places" aria-labelledby="tab-places">
                  {pois.error && (
                    <Banner
                      tone="crit"
                      title={t("placeNotSaved")}
                      action={
                        <button type="button" className="btn btn-ghost" onClick={pois.dismissError}>
                          {t("dismiss")}
                        </button>
                      }
                    >
                      {pois.error}
                    </Banner>
                  )}

                  {visiblePois.length === 0 ? (
                    <div className="empty">
                      <Icon name="waypoint" />
                      <p className="empty-title">{pois.pois.length === 0 ? t("noPlaces") : t("noneInView")}</p>
                      <p>{pois.pois.length === 0 ? t("noPlacesBody") : t("elsewhere", { count: pois.pois.length })}</p>
                    </div>
                  ) : (
                    <>
                      <p className="label">
                        {t("inView", { count: visiblePois.length })}
                        {pois.pois.length !== visiblePois.length && ` · ${t("total", { count: pois.pois.length })}`}
                      </p>
                      <ul className="list">
                        {visiblePois.map((p) => (
                          <li key={p.id}>
                            <button
                              type="button"
                              className="row"
                              aria-current={p.id === selectedPoi || undefined}
                              onClick={() => openPoi(p)}
                            >
                              <span className="row-mk" aria-hidden="true" />
                              <span className="row-main">
                                <span className="row-title">{p.name}</span>
                                <span className="row-meta">{coords(p.lat, p.lon)}</span>
                              </span>
                              <Icon name="chevron" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}

              <div className="map-panel-actions">
                {panelView === "regions" ? (
                  <button type="button" className="btn btn-primary btn-block" onClick={() => setView("add")}>
                    <Icon name="plus" />
                    {downloading ? t("showDownload") : t("addRegion")}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-block"
                    disabled={!center}
                    onClick={() => center && onPoiCreate(center.lat, center.lon)}
                  >
                    <Icon name="waypoint" />
                    {t("savePlace")}
                  </button>
                )}
              </div>
            </>
          )}
        </aside>

        <MapView
          regions={regions}
          theme={theme}
          preview={preview?.preview}
          regionFocus={regionFocus}
          onCursor={setCursor}
          onBounds={setBounds}
          pois={pois.pois}
          selectedPoiId={selectedPoi}
          focus={poiFocus}
          onPoiCreate={onPoiCreate}
          onPoiMove={onPoiMove}
          onPoiSelect={onPoiSelect}
          panelOpen={showPanel}
          onTogglePanel={() => setPanelOpen(!showPanel)}
          onFix={setFix}
          missionWaypoints={missionWaypoints.data ?? []}
          showMissions={showMissions}
          onToggleMissions={toggleMissions}
          onOpenMission={(id) => void navigate({ to: "/missions", search: { id } })}
        />
      </div>
    );
  }

  const context = bleed ? (
    <>
      {preview ? (
        <span>{t("preview", { label: preview.label })}</span>
      ) : (
        regions && <span>{regions.length ? t("regions", { count: regions.length }) : t("noRegionsShort")}</span>
      )}
      {fix && <span>GNSS ±{Math.round(fix.accuracy)} M</span>}
      {cursor && (
        <>
          <span>Z{formatNumber(cursor.zoom, undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</span>
          <span>{coords(cursor.lat, cursor.lon)}</span>
        </>
      )}
    </>
  ) : undefined;

  return (
    <Screen module="maps" title={title} bleed={bleed} context={context}>
      <ModuleGate id="maps">{body}</ModuleGate>

      {poiDraft && (
        <PoiDialog
          key={poiDraft.kind === "edit" ? poiDraft.poi.id : "new"}
          draft={poiDraft}
          onSave={async (req) => {
            if (poiDraft.kind === "edit") await pois.update(poiDraft.poi.id, req);
            else if (await pois.create(req)) toast(t("placeSaved"));
          }}
          onDelete={
            poiDraft.kind === "edit"
              ? async () => {
                  await pois.remove(poiDraft.poi.id);
                  toast(t("placeDeleted"));
                }
              : undefined
          }
          onClose={() => {
            setPoiDraft(null);
            setSelectedPoi(null);
            setPoiFocus(null);
          }}
        />
      )}
    </Screen>
  );
}

function RegionRow({
  t,
  region: r,
  confirming,
  canDelete,
  onFocus,
  onAskDelete,
  onDelete,
}: {
  t: MT;
  region: Region;
  confirming: boolean;
  /** only an admin deletes a region (shared data) */
  canDelete: boolean;
  onFocus: () => void;
  onAskDelete: () => void;
  onDelete: () => void;
}) {
  return (
    <li>
      <div className="row-actions">
        <button type="button" className="row" onClick={onFocus} aria-label={t("zoomTo", { label: r.label })}>
          <span className="monogram" aria-hidden="true">
            Z{r.maxzoom}
          </span>
          <span className="row-main">
            <span className="row-title">{r.label}</span>
            <span className="row-meta">
              Z{r.minzoom}–{r.maxzoom} · {t("build", { build: formatBuild(r.build) })}
            </span>
          </span>
          <span className="row-value">{bytes(r.bytes)}</span>
        </button>
        <a
          className="btn btn-icon"
          href={pmtilesUrl(r.name)}
          download
          title={t("exportFile", { name: r.name })}
          aria-label={t("exportLabel", { label: r.label })}
        >
          <Icon name="download" />
        </a>
        <button
          type="button"
          className="btn btn-icon"
          aria-label={t(confirming ? "keep" : "delete", { label: r.label })}
          title={canDelete ? undefined : t("onlyAdmin")}
          aria-expanded={confirming}
          disabled={!canDelete}
          onClick={onAskDelete}
        >
          <Icon name={confirming ? "close" : "trash"} />
        </button>
      </div>
      {confirming && (
        <div className="region-confirm">
          <p className="help">{t("removes", { size: bytes(r.bytes) })}</p>
          <HoldButton label={t("delete", { label: r.label })} onConfirm={onDelete} className="btn-block" />
        </div>
      )}
    </li>
  );
}
