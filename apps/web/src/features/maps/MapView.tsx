import type { GeoPolygon, Poi, Region } from "@outpost/api-client";
import { bearing as fmtBearing, coords, distance as fmtDistance, toast } from "@outpost/ui/outpost.js";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AttributionControl,
  Map as MapLibreMap,
  Marker,
  ScaleControl,
  type GeoJSONSource,
  type MapMouseEvent,
} from "../../app/maplibre";
import type { MissionWaypoint } from "@outpost/api-client";
import { MissionLayer } from "./missionLayer";
import { parseCoords } from "./parseCoords";
import { translate, useT } from "../../app/i18n";
import { mapsMessages } from "./messages";

/** For the imperative map code (markers, toasts): the current language. */
const tm = () => translate(mapsMessages);
import { Icon } from "../../ui/outpost";
import { allStyleUrl, bearingTo, metres, pathMetres, polygonBounds, regionsKey as toRegionsKey, toBbox, unionBbox, type Bbox } from "./lib";

const PREVIEW_SOURCE = "preview";
const MEASURE_SOURCE = "measure";
/** At most this many points in one measurement. */
const MEASURE_MAX = 100;

type LonLat = [number, number];

/** Touch equivalent of a right-click, in milliseconds. */
const LONG_PRESS_MS = 500;
/** How far a finger may wander before a long press counts as a pan instead. */
const LONG_PRESS_SLOP = 10;

export type Cursor = { lon: number; lat: number; zoom: number };

/** Last known own position, for the status strip. */
export type Fix = { lat: number; lon: number; accuracy: number; at: number };

/**
 * A region to frame. `at` is a timestamp so that picking the same region twice
 * still produces a new value and re-triggers the effect.
 */
export type RegionFocus = { bbox: Bbox; at: number };

type Props = {
  /** every downloaded region — all of them are rendered at once */
  regions: Region[];
  /** follows the UI theme: never a bright map in .t-dark */
  theme: "dark" | "light";
  /** boundary of a search result, drawn before it is downloaded */
  preview?: GeoPolygon;
  onCursor: (cursor: Cursor) => void;
  /** current viewport, so the panel can list only the POIs in view */
  onBounds: (bbox: Bbox) => void;
  pois: Poi[];
  selectedPoiId?: string | null;
  /** fly here when set; clear it once handled so the same POI can be revisited */
  focus?: { lat: number; lon: number } | null;
  /** frame this region when set, e.g. after clicking it in the panel */
  regionFocus?: RegionFocus | null;
  /** right-click or long-press on empty map */
  onPoiCreate: (lat: number, lon: number) => void;
  onPoiMove: (id: string, lat: number, lon: number) => void;
  onPoiSelect: (id: string) => void;
  panelOpen: boolean;
  onTogglePanel: () => void;
  onFix: (fix: Fix | null) => void;
  /** waypoints of open missions, drawn when showMissions is on */
  missionWaypoints: MissionWaypoint[];
  showMissions: boolean;
  onToggleMissions: () => void;
  onOpenMission: (missionId: string) => void;
};

/** A token's current value (the map paints with real colours, not var()). */
function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function MapView({
  regions,
  theme,
  preview,
  onCursor,
  onBounds,
  pois,
  selectedPoiId,
  focus,
  regionFocus,
  onPoiCreate,
  onPoiMove,
  onPoiSelect,
  panelOpen,
  onTogglePanel,
  onFix,
  missionWaypoints,
  showMissions,
  onToggleMissions,
  onOpenMission,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [center, setCenter] = useState<{ lon: number; lat: number } | null>(null);
  // One MapLibre Marker per POI id, diffed against `pois` below.
  const markers = useRef(new Map<string, Marker>());
  const own = useRef<Marker | null>(null);
  // "Go to coordinates": the field, and the mark at the place it went to
  const [gotoOpen, setGotoOpen] = useState(false);
  const [gotoText, setGotoText] = useState("");
  const [gotoError, setGotoError] = useState<string | null>(null);
  const [target, setTarget] = useState<{ lat: number; lon: number; swapped: boolean; outside: boolean } | null>(null);
  const targetMarker = useRef<Marker | null>(null);
  const gotoInput = useRef<HTMLInputElement>(null);
  const watch = useRef<number | null>(null);
  const follow = useRef(false);
  // The map is created once, so its listeners read the latest props from here
  // instead of closing over the first render's values.
  const handlers = useRef({ onPoiCreate, onPoiMove, onPoiSelect, onBounds, onCursor, onFix });
  handlers.current = { onPoiCreate, onPoiMove, onPoiSelect, onBounds, onCursor, onFix };
  const openMission = useRef(onOpenMission);
  openMission.current = onOpenMission;
  const missionLayer = useRef<MissionLayer | null>(null);
  // Measure distance: points tapped on the map, drawn as a line
  const [measuring, setMeasuring] = useState(false);
  const [measure, setMeasure] = useState<LonLat[]>([]);
  const measuringRef = useRef(false);
  measuringRef.current = measuring;
  const measureMarkers = useRef<Marker[]>([]);
  const [ownFix, setOwnFix] = useState<LonLat | null>(null);

  // Identity of the region set: changes when one is added, removed or rebuilt.
  const regionsKey = toRegionsKey(regions);
  // With no region yet, still allow zooming in on a search preview.
  const maxZoom = regions.length ? Math.max(...regions.map((r) => r.maxzoom)) + 2 : 16;

  // Create the map once; styles and viewport are driven by the effects below.
  useEffect(() => {
    if (!container.current || map.current) return;
    const instance = new MapLibreMap({
      container: container.current,
      style: allStyleUrl(theme),
      bounds: unionBbox(regions),
      fitBoundsOptions: { padding: 24 },
      maxZoom,
      attributionControl: false,
      hash: true,
    });
    instance.addControl(new ScaleControl({ maxWidth: 120, unit: "metric" }), "bottom-left");
    instance.addControl(new AttributionControl({ compact: true }), "bottom-left");

    const report = () => {
      const { lng, lat } = instance.getCenter();
      handlers.current.onCursor({ lon: lng, lat, zoom: instance.getZoom() });
      const bounds = instance.getBounds();
      handlers.current.onBounds([
        bounds.getWest(),
        bounds.getSouth(),
        bounds.getEast(),
        bounds.getNorth(),
      ]);
    };
    const settle = () => {
      const { lng, lat } = instance.getCenter();
      setCenter({ lon: lng, lat });
    };
    instance.on("move", report);
    instance.on("moveend", settle);
    instance.on("rotate", () => setRotation(instance.getBearing()));
    instance.on("mousemove", (e: MapMouseEvent) =>
      handlers.current.onCursor({ lon: e.lngLat.lng, lat: e.lngLat.lat, zoom: instance.getZoom() }),
    );
    // A manual pan stops following the own position.
    instance.on("dragstart", () => {
      follow.current = false;
    });
    instance.on("load", () => {
      setReady(true);
      report();
      settle();
    });

    // Measuring: every click or tap on the map adds a point.
    instance.on("click", (e: MapMouseEvent) => {
      if (!measuringRef.current) return;
      setMeasure((m) => (m.length >= MEASURE_MAX ? m : [...m, [e.lngLat.lng, e.lngLat.lat]]));
    });

    // Right-click to drop a POI. The browser menu is suppressed by MapLibre.
    instance.on("contextmenu", (e: MapMouseEvent) => {
      handlers.current.onPoiCreate(e.lngLat.lat, e.lngLat.lng);
    });

    // Touch has no contextmenu, so synthesise one from a stationary long press.
    const canvas = instance.getCanvasContainer();
    let timer: number | undefined;
    let origin: { x: number; y: number } | null = null;

    const cancelPress = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = undefined;
      origin = null;
    };
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return cancelPress();
      const touch = event.touches[0];
      if (!touch) return;
      const rect = canvas.getBoundingClientRect();
      const point = { x: touch.clientX - rect.left, y: touch.clientY - rect.top };
      origin = point;
      timer = window.setTimeout(() => {
        const { lat, lng } = instance.unproject([point.x, point.y]);
        handlers.current.onPoiCreate(lat, lng);
        cancelPress();
      }, LONG_PRESS_MS);
    };
    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!origin || !touch) return cancelPress();
      const rect = canvas.getBoundingClientRect();
      const dx = touch.clientX - rect.left - origin.x;
      const dy = touch.clientY - rect.top - origin.y;
      if (Math.hypot(dx, dy) > LONG_PRESS_SLOP) cancelPress();
    };

    canvas.addEventListener("touchstart", onTouchStart, { passive: true });
    canvas.addEventListener("touchmove", onTouchMove, { passive: true });
    canvas.addEventListener("touchend", cancelPress);
    canvas.addEventListener("touchcancel", cancelPress);

    // The panel opens and closes next to the map, not just on window resize.
    const resize = new ResizeObserver(() => instance.resize());
    resize.observe(container.current);

    map.current = instance;
    return () => {
      resize.disconnect();
      cancelPress();
      canvas.removeEventListener("touchstart", onTouchStart);
      canvas.removeEventListener("touchmove", onTouchMove);
      canvas.removeEventListener("touchend", cancelPress);
      canvas.removeEventListener("touchcancel", cancelPress);
      for (const marker of markers.current.values()) marker.remove();
      markers.current.clear();
      own.current?.remove();
      own.current = null;
      if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
      watch.current = null;
      missionLayer.current?.remove();
      missionLayer.current = null;
      targetMarker.current?.remove();
      targetMarker.current = null;
      for (const m of measureMarkers.current) m.remove();
      measureMarkers.current = [];
      instance.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Go to coordinates: fly there and mark the place (one mark at a time)
  const goTo = () => {
    const instance = map.current;
    const r = parseCoords(gotoText);
    if ("error" in r) {
      setGotoError(r.error);
      return;
    }
    setGotoError(null);
    const outside = !regions.some((g) => r.lon >= g.bbox[0]! && r.lon <= g.bbox[2]! && r.lat >= g.bbox[1]! && r.lat <= g.bbox[3]!);
    setTarget({ ...r, outside });
    if (!instance) return;
    instance.flyTo({ center: [r.lon, r.lat], zoom: Math.min(Math.max(instance.getZoom(), 15), instance.getMaxZoom()), duration: 1200 });
    if (!targetMarker.current) {
      const element = document.createElement("div");
      element.className = "mk mk-target";
      element.setAttribute("role", "img");
      const shape = document.createElement("span");
      shape.className = "mk-shape";
      element.append(shape);
      targetMarker.current = new Marker({ element, anchor: "center" }).setLngLat([r.lon, r.lat]).addTo(instance);
    }
    targetMarker.current.setLngLat([r.lon, r.lat]);
    targetMarker.current.getElement().setAttribute("aria-label", tm()("coordinates", { coords: coords(r.lat, r.lon) }));
  };
  const clearTarget = () => {
    targetMarker.current?.remove();
    targetMarker.current = null;
    setTarget(null);
    setGotoText("");
    setGotoError(null);
  };
  useEffect(() => {
    if (gotoOpen) gotoInput.current?.focus();
  }, [gotoOpen]);

  // The mission layer: waypoints of open missions, switched on and off
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;
    missionLayer.current ??= new MissionLayer(instance, (id) => openMission.current(id));
    missionLayer.current.set(showMissions ? missionWaypoints : []);
  }, [missionWaypoints, showMissions, ready]);

  // Reload the combined style when the theme changes or a region is added,
  // removed or rebuilt. The viewport is deliberately left alone: `hash: true`
  // keeps the camera in the URL, and re-framing here would fight it.
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;
    instance.setStyle(allStyleUrl(theme));
    instance.setMaxZoom(maxZoom);
  }, [regionsKey, theme, maxZoom, ready]);

  // Frame a region picked from the panel.
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready || !regionFocus) return;
    instance.fitBounds(regionFocus.bbox, { padding: 24, duration: 600 });
  }, [regionFocus, ready]);

  // Boundary of the candidate being considered in the add view, in --info.
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;

    const attach = () => {
      if (!instance.isStyleLoaded()) return;

      if (!preview) {
        if (instance.getLayer(`${PREVIEW_SOURCE}-line`)) {
          instance.removeLayer(`${PREVIEW_SOURCE}-line`);
        }
        if (instance.getLayer(`${PREVIEW_SOURCE}-fill`)) {
          instance.removeLayer(`${PREVIEW_SOURCE}-fill`);
        }
        if (instance.getSource(PREVIEW_SOURCE)) instance.removeSource(PREVIEW_SOURCE);
        return;
      }

      const data = {
        type: "Feature" as const,
        properties: {},
        geometry: preview as unknown as GeoJSON.Geometry,
      };
      const source = instance.getSource(PREVIEW_SOURCE) as GeoJSONSource | undefined;
      if (source) {
        source.setData(data);
        return;
      }

      instance.addSource(PREVIEW_SOURCE, { type: "geojson", data });
      instance.addLayer({
        id: `${PREVIEW_SOURCE}-fill`,
        type: "fill",
        source: PREVIEW_SOURCE,
        paint: { "fill-color": token("--info-soft") },
      });
      instance.addLayer({
        id: `${PREVIEW_SOURCE}-line`,
        type: "line",
        source: PREVIEW_SOURCE,
        paint: { "line-color": token("--info"), "line-width": 2, "line-dasharray": [2, 1] },
      });
    };

    attach();
    instance.on("styledata", attach);
    instance.on("idle", attach);
    return () => {
      instance.off("styledata", attach);
      instance.off("idle", attach);
    };
  }, [preview, ready]);

  // Frame a candidate so you can see what you are about to download.
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready || !preview) return;
    const bounds = polygonBounds(preview);
    if (bounds) instance.fitBounds(bounds, { padding: 48, duration: 600 });
  }, [preview, ready]);

  // Points of interest: square "saved place" markers with a mono label. DOM
  // markers survive setStyle (which drops custom sources), take their colours
  // from the tokens, and MapLibre gives us dragging for free.
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;

    const seen = new Set<string>();

    for (const poi of pois) {
      seen.add(poi.id);
      const existing = markers.current.get(poi.id);
      const selected = poi.id === selectedPoiId;

      if (existing) {
        const position = existing.getLngLat();
        if (position.lng !== poi.lon || position.lat !== poi.lat) {
          existing.setLngLat([poi.lon, poi.lat]);
        }
        const element = existing.getElement();
        const label = element.querySelector(".mk-label");
        if (label && label.textContent !== poi.name) label.textContent = poi.name;
        element.setAttribute("aria-label", tm()("savedPlace", { name: poi.name }));
        element.setAttribute("aria-pressed", String(selected));
        continue;
      }

      const element = document.createElement("button");
      element.type = "button";
      element.className = "mk poi-mk";
      element.setAttribute("aria-label", tm()("savedPlace", { name: poi.name }));
      element.setAttribute("aria-pressed", String(selected));
      const shape = document.createElement("span");
      shape.className = "mk-shape";
      const label = document.createElement("span");
      label.className = "mk-label";
      label.textContent = poi.name;
      element.append(shape, label);

      // Anchored at the top, then shifted up by half the 16 px square so the
      // square's centre sits on the coordinate and the label hangs below.
      const marker = new Marker({ element, anchor: "top", offset: [0, -8], draggable: true })
        .setLngLat([poi.lon, poi.lat])
        .addTo(instance);

      // A drag ends with a click on the element; ignore that one.
      let dragged = false;
      marker.on("dragstart", () => {
        dragged = true;
      });
      marker.on("dragend", () => {
        const { lng, lat } = marker.getLngLat();
        handlers.current.onPoiMove(poi.id, lat, lng);
      });
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        if (dragged) {
          dragged = false;
          return;
        }
        handlers.current.onPoiSelect(poi.id);
      });

      markers.current.set(poi.id, marker);
    }

    for (const [id, marker] of markers.current) {
      if (seen.has(id)) continue;
      marker.remove();
      markers.current.delete(id);
    }
  }, [pois, selectedPoiId, ready]);

  // Centre on a POI picked from the panel.
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready || !focus) return;
    instance.easeTo({
      center: [focus.lon, focus.lat],
      zoom: Math.max(instance.getZoom(), 13),
      duration: 600,
    });
  }, [focus, ready]);

  function locate() {
    const instance = map.current;
    if (!instance) return;
    if (!("geolocation" in navigator) || !window.isSecureContext) {
      toast(tm()("needsHttps"));
      return;
    }
    follow.current = true;
    const marker = own.current;
    if (marker) {
      instance.easeTo({ center: marker.getLngLat(), zoom: Math.max(instance.getZoom(), 14) });
    }
    if (watch.current !== null) return;

    watch.current = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude: lat, longitude: lon, accuracy } = pos.coords;
        handlers.current.onFix({ lat, lon, accuracy, at: pos.timestamp });
        setOwnFix([lon, lat]);
        if (!own.current) {
          const element = document.createElement("div");
          element.className = "mk mk-own";
          element.setAttribute("role", "img");
          element.setAttribute("aria-label", tm()("yourPosition"));
          const shape = document.createElement("span");
          shape.className = "mk-shape";
          element.append(shape);
          own.current = new Marker({ element, anchor: "center" }).setLngLat([lon, lat]).addTo(instance);
        } else {
          own.current.setLngLat([lon, lat]);
        }
        if (follow.current) {
          instance.easeTo({ center: [lon, lat], zoom: Math.max(instance.getZoom(), 14) });
        }
      },
      (err) => {
        handlers.current.onFix(null);
        setOwnFix(null);
        if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
        watch.current = null;
        toast(
          err.code === err.PERMISSION_DENIED
            ? tm()("blocked")
            : tm()("noFix"),
        );
      },
      { enableHighAccuracy: true, maximumAge: 10_000 },
    );
  }

  // Measure: one draggable square per point, and the line through them in
  // --acc (a GeoJSON layer, attached again after every style change).
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;
    const list = measureMarkers.current;
    while (list.length > measure.length) list.pop()!.remove();
    measure.forEach((p, i) => {
      let marker = list[i];
      if (!marker) {
        const element = document.createElement("div");
        element.className = "mk mk-measure";
        element.setAttribute("role", "img");
        const shape = document.createElement("span");
        shape.className = "mk-shape";
        element.append(shape);
        // a tap or the end of a drag on a point isn't a new point
        element.addEventListener("click", (event) => event.stopPropagation());
        marker = new Marker({ element, anchor: "center", draggable: true }).setLngLat(p).addTo(instance);
        const index = i;
        marker.on("dragend", () => {
          const { lng, lat } = marker!.getLngLat();
          setMeasure((m) => m.map((q, j) => (j === index ? [lng, lat] : q)));
        });
        list.push(marker);
      } else {
        marker.setLngLat(p);
      }
      marker.getElement().setAttribute("aria-label", tm()("measurePoint", { n: i + 1, coords: coords(p[1], p[0]) }));
    });

    const attach = () => {
      if (!instance.isStyleLoaded()) return;
      const data = { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: measure } };
      const source = instance.getSource(MEASURE_SOURCE) as GeoJSONSource | undefined;
      if (measure.length < 2) {
        if (instance.getLayer(`${MEASURE_SOURCE}-line`)) instance.removeLayer(`${MEASURE_SOURCE}-line`);
        if (source) instance.removeSource(MEASURE_SOURCE);
        return;
      }
      if (source) {
        source.setData(data);
        return;
      }
      instance.addSource(MEASURE_SOURCE, { type: "geojson", data });
      instance.addLayer({
        id: `${MEASURE_SOURCE}-line`,
        type: "line",
        source: MEASURE_SOURCE,
        paint: { "line-color": token("--acc"), "line-width": 3, "line-dasharray": [2, 1] },
      });
    };
    attach();
    instance.on("styledata", attach);
    instance.on("idle", attach);
    return () => {
      instance.off("styledata", attach);
      instance.off("idle", attach);
    };
  }, [measure, ready]);

  // A crosshair while measuring: a tap adds a point instead of doing nothing.
  useEffect(() => {
    const canvas = map.current?.getCanvas();
    if (canvas) canvas.style.cursor = measuring ? "crosshair" : "";
  }, [measuring, ready]);

  const toggleMeasure = () => {
    if (measuring) {
      setMeasuring(false);
      setMeasure([]);
    } else {
      setGotoOpen(false);
      setMeasuring(true);
    }
  };

  // Cache badge: which downloaded region the map centre falls in.
  const cached = useMemo(() => {
    if (!center) return undefined;
    return regions.find((r) => {
      const [minLon, minLat, maxLon, maxLat] = toBbox(r.bbox);
      return center.lon >= minLon && center.lon <= maxLon && center.lat >= minLat && center.lat <= maxLat;
    });
  }, [center, regions]);

  const t = useT(mapsMessages);

  return (
    <div className="map-view">
      <div ref={container} className="map-canvas" />

      {center && regions.length > 0 && (
        <span
          className={`badge map-badge ${cached ? "badge-ok" : "badge-cau"}`}
          role="status"
        >
          <Icon name={cached ? "ok" : "caution"} />
          <span className="map-badge-text">
            {cached ? t("tilesCached", { label: cached.label }) : t("notCached")}
          </span>
        </span>
      )}

      {gotoOpen && (
        <form
          className="map-goto"
          role="search"
          aria-label={t("goTo")}
          onSubmit={(e) => {
            e.preventDefault();
            goTo();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setGotoOpen(false);
          }}
        >
          <div className="map-goto-row">
            <input
              ref={gotoInput}
              className="input"
              value={gotoText}
              onChange={(e) => setGotoText(e.target.value)}
              placeholder="46.7546, 7.6296"
              aria-label={t("coordsLabel")}
              aria-invalid={!!gotoError}
              aria-describedby="map-goto-help"
              autoComplete="off"
              spellCheck={false}
              inputMode="text"
            />
            <button type="submit" className="btn btn-primary">
              {t("go")}
            </button>
            <button type="button" className="btn btn-icon" aria-label={t("close")} onClick={() => setGotoOpen(false)}>
              <Icon name="close" />
            </button>
          </div>
          {gotoError ? (
            <p className="map-goto-msg is-error" id="map-goto-help" role="alert">
              {gotoError}
            </p>
          ) : target ? (
            <div className="map-goto-msg" id="map-goto-help" aria-live="polite">
              <span className="data">{coords(target.lat, target.lon)}</span>
              {target.swapped && <span className="fg2">{t("readAs", { lat: target.lat, lon: target.lon })}</span>}
              {target.outside && <span className="fg2">{t("outside")}</span>}
              <span className="map-goto-actions">
                <button type="button" className="btn btn-sm" onClick={() => handlers.current.onPoiCreate(target.lat, target.lon)}>
                  <Icon name="plus" />
                  {t("saveAsPlace")}
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={clearTarget}>
                  {t("clear")}
                </button>
              </span>
            </div>
          ) : (
            <p className="map-goto-msg fg2" id="map-goto-help">
              {t("formats")}
            </p>
          )}
        </form>
      )}

      {measuring && (
        <MeasurePanel
          points={measure}
          own={ownFix}
          onUndo={() => setMeasure((m) => m.slice(0, -1))}
          onClear={() => setMeasure([])}
          onClose={toggleMeasure}
        />
      )}

      <div className="map-ctrls">
        <button
          type="button"
          className="btn btn-icon"
          aria-label={gotoOpen ? t("closeGoTo") : t("goTo")}
          title={t("goTo")}
          aria-pressed={gotoOpen}
          aria-expanded={gotoOpen}
          onClick={() => {
            if (!gotoOpen) {
              setMeasuring(false);
              setMeasure([]);
            }
            setGotoOpen(!gotoOpen);
          }}
        >
          <Icon name="search" />
        </button>
        <button
          type="button"
          className="btn btn-icon"
          aria-label={measuring ? t("stopMeasuring") : t("measureDistance")}
          title={t("measureDistance")}
          aria-pressed={measuring}
          onClick={toggleMeasure}
        >
          <Icon name="ruler" />
        </button>
        <button
          type="button"
          className="btn btn-icon"
          aria-label={panelOpen ? t("hideRegions") : t("showRegions")}
          aria-pressed={panelOpen}
          aria-controls="maps-panel"
          onClick={onTogglePanel}
        >
          <Icon name="list" />
        </button>
        <button
          type="button"
          className="btn btn-icon"
          aria-label={showMissions ? t("hideWaypoints") : t("showWaypoints")}
          title={showMissions ? t("waypointsShown", { count: missionWaypoints.length }) : t("waypointsHidden")}
          aria-pressed={showMissions}
          onClick={onToggleMissions}
        >
          <Icon name="waypoint" />
        </button>
        <div className="group" role="group" aria-label={t("zoom")}>
          <button
            type="button"
            className="btn btn-icon"
            aria-label={t("zoomIn")}
            onClick={() => map.current?.zoomIn()}
          >
            <Icon name="plus" />
          </button>
          <button
            type="button"
            className="btn btn-icon"
            aria-label={t("zoomOut")}
            onClick={() => map.current?.zoomOut()}
          >
            <Icon name="minus" />
          </button>
        </div>
        <button
          type="button"
          className="btn btn-icon map-compass"
          aria-label={t("resetNorth", { bearing: fmtBearing(rotation) })}
          title={t("heading", { bearing: fmtBearing(rotation) })}
          onClick={() => map.current?.easeTo({ bearing: 0, pitch: 0 })}
          style={{ "--map-bearing": `${-rotation}deg` } as React.CSSProperties}
        >
          <Icon name="compass" />
        </button>
      </div>

      <button type="button" className="map-locate" aria-label={t("showPosition")} onClick={locate}>
        <Icon name="locate" />
      </button>
    </div>
  );
}

/** The measurement: total length, the last leg with its bearing, and the distance from your position. */
function MeasurePanel({
  points,
  own,
  onUndo,
  onClear,
  onClose,
}: {
  points: LonLat[];
  own: LonLat | null;
  onUndo: () => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const t = useT(mapsMessages);
  const last = points.at(-1);
  const prev = points.at(-2);
  return (
    <div className="map-goto map-measure" role="region" aria-label={t("measureDistance")}>
      <div className="map-measure-head">
        <span className="label">{t("measureDistance")}</span>
        <button type="button" className="btn btn-icon" aria-label={t("stopMeasuring")} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {points.length === 0 ? (
        <p className="map-goto-msg fg2">{t("tapToAdd")}</p>
      ) : (
        <div className="map-goto-msg" aria-live="polite">
          <span className="data map-measure-total">{points.length < 2 ? "0 m" : fmtDistance(pathMetres(points))}</span>
          <span className="fg2">
            {t("points", { count: points.length })}
            {last && prev
              ? ` · ${t("lastLeg", { distance: fmtDistance(metres(prev, last)), bearing: fmtBearing(bearingTo(prev, last)) })}`
              : ""}
          </span>
          {own && last && (
            <span className="fg2">
              {t("fromYou", { distance: fmtDistance(metres(own, last)), bearing: fmtBearing(bearingTo(own, last)) })}
            </span>
          )}
        </div>
      )}
      {points.length > 0 && (
        <span className="map-goto-actions">
          <button type="button" className="btn btn-sm" onClick={onUndo}>
            <Icon name="back" />
            {t("undo")}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClear}>
            {t("clear")}
          </button>
        </span>
      )}
    </div>
  );
}
