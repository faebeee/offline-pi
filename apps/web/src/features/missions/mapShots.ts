import type { Region, Waypoint } from "@outpost/api-client";
import { translate } from "../../app/i18n";
import { missionsMessages } from "./messages";
import { LngLatBounds, Map as MapLibreMap } from "../../app/maplibre";
import { allStyleUrl } from "../maps/lib";

/** Map images for the printed briefing: data URLs (JPEG). */
export type MapShots = {
  /** every waypoint (and the route), null without waypoints */
  overview: string | null;
  /** a close-up per waypoint id; missing: outside the downloaded regions or failed */
  points: Record<string, string>;
  /** waypoint ids outside every downloaded region */
  outside: string[];
  /** a fingerprint of what was drawn, to reuse the images while nothing changed */
  key: string;
};

const SOURCE = "print-waypoints";
const ROUTE = "print-route";
/** a font the offline map server has (apps/maps assets) */
const FONT = ["Noto Sans Medium"];
/** at most this many close-ups (each takes a second or two) */
export const MAX_CLOSEUPS = 40;
const IDLE_TIMEOUT_MS = 12_000;
const CLOSEUP_ZOOM = 15;

/** What the images show: waypoints, their order and the route switch. */
export function shotsKey(waypoints: Waypoint[], route: boolean, regions: Region[]): string {
  return JSON.stringify([route, waypoints.map((w) => [w.id, w.lat, w.lon, w.kind]), regions.map((r) => `${r.name}@${r.build}`)]);
}

/** Token colours of the light theme (the paper), as real colour values for the canvas. */
function lightColours(): Record<string, string> {
  const probe = document.createElement("div");
  probe.className = "t-light";
  probe.style.display = "none";
  document.body.appendChild(probe);
  const css = getComputedStyle(probe);
  const get = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const colours = {
    meeting: get("--info", "#2563eb"),
    objective: get("--acc", "#d97706"),
    camp: get("--ok", "#16a34a"),
    water: get("--info", "#0284c7"),
    danger: get("--crit", "#dc2626"),
    other: get("--fg2", "#475569"),
    route: get("--acc", "#d97706"),
    halo: get("--bg", "#ffffff"),
    text: get("--fg", "#111111"),
  };
  probe.remove();
  return colours;
}

const inside = (w: Waypoint, regions: Region[]) =>
  regions.some((r) => w.lon >= r.bbox[0]! && w.lon <= r.bbox[2]! && w.lat >= r.bbox[1]! && w.lat <= r.bbox[3]!);

/** Resolves when the map has drawn everything it can (or after a timeout). */
function idle(map: MapLibreMap): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, IDLE_TIMEOUT_MS);
    map.once("idle", () => {
      clearTimeout(timer);
      // one more frame, so the canvas holds the final picture
      requestAnimationFrame(() => resolve());
    });
  });
}

/**
 * Renders the map images for printing with an offscreen MapLibre map: the
 * same offline style from core as the Maps screen (light theme, for paper),
 * the waypoints drawn as numbered dots in their kind's colour, the route as
 * a line. Nothing comes from the internet. ONPROGRESS gets (done, total).
 */
export async function renderMapShots(
  waypoints: Waypoint[],
  route: boolean,
  regions: Region[],
  onProgress: (done: number, total: number) => void,
): Promise<MapShots> {
  const key = shotsKey(waypoints, route, regions);
  const shots: MapShots = { overview: null, points: {}, outside: waypoints.filter((w) => !inside(w, regions)).map((w) => w.id), key };
  if (!waypoints.length) return shots;
  const closeups = waypoints.filter((w) => !shots.outside.includes(w.id)).slice(0, MAX_CLOSEUPS);
  const total = 1 + closeups.length;
  onProgress(0, total);

  const colours = lightColours();
  const container = document.createElement("div");
  // offscreen, but laid out (a hidden map has no size)
  Object.assign(container.style, { position: "fixed", left: "-10000px", top: "0", width: "800px", height: "520px" });
  document.body.appendChild(container);
  const maxZoom = regions.length ? Math.max(...regions.map((r) => r.maxzoom)) + 2 : 16;
  const map = new MapLibreMap({
    container,
    style: allStyleUrl("light"),
    center: [waypoints[0]!.lon, waypoints[0]!.lat],
    zoom: 12,
    maxZoom,
    pixelRatio: 2,
    interactive: false,
    attributionControl: false,
    fadeDuration: 0,
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(translate(missionsMessages)("mapNotLoaded"))), IDLE_TIMEOUT_MS);
      map.once("load", () => {
        clearTimeout(timer);
        resolve();
      });
      map.once("error", (e) => {
        clearTimeout(timer);
        reject(e.error ?? new Error(translate(missionsMessages)("mapNotLoaded")));
      });
    });

    const features = waypoints.map((w, i) => ({
      type: "Feature" as const,
      properties: { id: w.id, n: String(i + 1), colour: colours[w.kind] ?? colours.other, focus: 0 },
      geometry: { type: "Point" as const, coordinates: [w.lon, w.lat] },
    }));
    map.addSource(SOURCE, { type: "geojson", data: { type: "FeatureCollection", features } });
    if (route && waypoints.length > 1) {
      map.addSource(ROUTE, {
        type: "geojson",
        data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: waypoints.map((w) => [w.lon, w.lat]) } },
      });
      map.addLayer({ id: ROUTE, type: "line", source: ROUTE, layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": colours.route, "line-width": 4, "line-opacity": 0.85 } });
    }
    map.addLayer({
      id: `${SOURCE}-dot`,
      type: "circle",
      source: SOURCE,
      paint: {
        "circle-radius": ["case", ["==", ["get", "focus"], 1], 15, 11],
        "circle-color": ["get", "colour"],
        "circle-stroke-color": colours.halo,
        "circle-stroke-width": ["case", ["==", ["get", "focus"], 1], 4, 2],
      },
    });
    map.addLayer({
      id: `${SOURCE}-n`,
      type: "symbol",
      source: SOURCE,
      layout: { "text-field": ["get", "n"], "text-font": FONT, "text-size": 12, "text-allow-overlap": true, "text-ignore-placement": true },
      paint: { "text-color": colours.halo },
    });

    // the overview: every waypoint
    if (waypoints.length === 1) {
      map.jumpTo({ center: [waypoints[0]!.lon, waypoints[0]!.lat], zoom: Math.min(13, maxZoom) });
    } else {
      const b = new LngLatBounds();
      for (const w of waypoints) b.extend([w.lon, w.lat]);
      map.fitBounds(b, { padding: 56, maxZoom: CLOSEUP_ZOOM, duration: 0 });
    }
    await idle(map);
    shots.overview = map.getCanvas().toDataURL("image/jpeg", 0.85);
    onProgress(1, total);

    // a close-up per waypoint, that one drawn larger
    container.style.width = "560px";
    container.style.height = "380px";
    map.resize();
    const source = map.getSource(SOURCE) as import("maplibre-gl").GeoJSONSource;
    for (const [i, w] of closeups.entries()) {
      source.setData({ type: "FeatureCollection", features: features.map((f) => ({ ...f, properties: { ...f.properties, focus: f.properties.id === w.id ? 1 : 0 } })) });
      map.jumpTo({ center: [w.lon, w.lat], zoom: Math.min(CLOSEUP_ZOOM, maxZoom) });
      await idle(map);
      shots.points[w.id] = map.getCanvas().toDataURL("image/jpeg", 0.85);
      onProgress(2 + i, total);
    }
  } finally {
    map.remove();
    container.remove();
  }
  return shots;
}
