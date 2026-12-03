import type { Region, Waypoint } from "@outpost/api-client";
import { useEffect, useRef, useState } from "react";
import {
  AttributionControl,
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  ScaleControl,
  type GeoJSONSource,
  type MapMouseEvent,
} from "../../app/maplibre";
import { Icon } from "../../ui/outpost";
import { allStyleUrl, unionBbox } from "../maps/lib";
import { KIND_INFO, KINDS } from "./lib";
import { useT } from "../../app/i18n";
import { missionsMessages } from "./messages";

const ROUTE = "mission-route";

/** A token's current value (the map paints with real colours, not var()). */
function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export type Focus = { lat: number; lon: number; at: number };

/**
 * The mission's waypoints on the offline map (the same style from core as
 * the Maps screen: every downloaded region, nothing from the internet).
 * A click or tap on the map asks for a new waypoint there; markers can be
 * dragged; the route line follows the list order.
 */
export function MissionMap({
  regions,
  theme,
  waypoints,
  route,
  focus,
  selected,
  onAdd,
  onSelect,
  onMove,
}: {
  regions: Region[];
  theme: "dark" | "light";
  waypoints: Waypoint[];
  route: boolean;
  focus: Focus | null;
  selected: string | null;
  onAdd: (lat: number, lon: number) => void;
  onSelect: (id: string) => void;
  onMove: (id: string, lat: number, lon: number) => void;
}) {
  const t = useT(missionsMessages);
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const markers = useRef(new Map<string, Marker>());
  const [ready, setReady] = useState(false);
  const handlers = useRef({ onAdd, onSelect, onMove });
  handlers.current = { onAdd, onSelect, onMove };
  const latest = useRef(waypoints);
  latest.current = waypoints;

  const maxZoom = regions.length ? Math.max(...regions.map((r) => r.maxzoom)) + 2 : 16;
  const regionsKey = regions.map((r) => `${r.name}@${r.build}`).join(",");

  /** frames the waypoints, or every region when there are none */
  const fit = (instance: MapLibreMap, animate: boolean) => {
    const wps = latest.current;
    const duration = animate ? 600 : 0;
    if (wps.length === 1 && wps[0]) {
      instance.easeTo({ center: [wps[0].lon, wps[0].lat], zoom: Math.min(13, instance.getMaxZoom()), duration });
    } else if (wps.length > 1) {
      const b = new LngLatBounds();
      for (const w of wps) b.extend([w.lon, w.lat]);
      instance.fitBounds(b, { padding: 48, maxZoom: 15, duration });
    } else {
      const all = unionBbox(regions);
      if (all) instance.fitBounds(all, { padding: 24, duration });
    }
  };

  // create the map once
  useEffect(() => {
    if (!container.current || map.current) return;
    const instance = new MapLibreMap({
      container: container.current,
      style: allStyleUrl(theme),
      bounds: unionBbox(regions),
      fitBoundsOptions: { padding: 24 },
      maxZoom,
      attributionControl: false,
    });
    instance.addControl(new ScaleControl({ maxWidth: 120, unit: "metric" }), "bottom-left");
    instance.addControl(new AttributionControl({ compact: true }), "bottom-left");
    instance.on("load", () => {
      setReady(true);
      fit(instance, false);
    });
    instance.on("click", (e: MapMouseEvent) => handlers.current.onAdd(e.lngLat.lat, e.lngLat.lng));
    const resize = new ResizeObserver(() => instance.resize());
    resize.observe(container.current);
    map.current = instance;
    return () => {
      resize.disconnect();
      for (const marker of markers.current.values()) marker.remove();
      markers.current.clear();
      instance.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // theme or regions changed: reload the style (the camera stays)
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;
    instance.setStyle(allStyleUrl(theme));
    instance.setMaxZoom(maxZoom);
  }, [theme, regionsKey, maxZoom, ready]);

  // centre on a waypoint picked from the list
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready || !focus) return;
    instance.easeTo({ center: [focus.lon, focus.lat], zoom: Math.max(instance.getZoom(), 14), duration: 600 });
  }, [focus, ready]);

  // the route: a line through the waypoints in list order, in the accent (active route)
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;
    const coords = waypoints.map((w) => [w.lon, w.lat]);
    const attach = () => {
      if (!instance.isStyleLoaded()) return;
      if (!route || coords.length < 2) {
        if (instance.getLayer(ROUTE)) instance.removeLayer(ROUTE);
        if (instance.getSource(ROUTE)) instance.removeSource(ROUTE);
        return;
      }
      const data = { type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: coords } };
      const source = instance.getSource(ROUTE) as GeoJSONSource | undefined;
      if (source) {
        source.setData(data);
        return;
      }
      instance.addSource(ROUTE, { type: "geojson", data });
      instance.addLayer({
        id: ROUTE,
        type: "line",
        source: ROUTE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": token("--acc"), "line-width": 3, "line-dasharray": [2, 1.5] },
      });
    };
    attach();
    instance.on("styledata", attach);
    instance.on("idle", attach);
    return () => {
      instance.off("styledata", attach);
      instance.off("idle", attach);
    };
  }, [waypoints, route, ready]);

  // markers: one DOM marker per waypoint (they survive setStyle and use the tokens)
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;
    const seen = new Set<string>();
    waypoints.forEach((w, i) => {
      seen.add(w.id);
      const kind = KIND_INFO[w.kind];
      const text = route ? `${i + 1} · ${w.name}` : w.name;
      const aria = `${kind.label} ${w.name}${route ? `, ${t("stop", { n: i + 1 })}` : ""}`;
      let marker = markers.current.get(w.id);
      if (!marker) {
        const element = document.createElement("button");
        element.type = "button";
        element.className = "mk mission-mk";
        const shape = document.createElement("span");
        shape.className = "mk-shape mission-mk-shape";
        const label = document.createElement("span");
        label.className = "mk-label";
        element.append(shape, label);
        const m = new Marker({ element, anchor: "top", offset: [0, -11], draggable: true }).setLngLat([w.lon, w.lat]).addTo(instance);
        let dragged = false;
        m.on("dragstart", () => {
          dragged = true;
        });
        m.on("dragend", () => {
          const { lng, lat } = m.getLngLat();
          handlers.current.onMove(w.id, lat, lng);
        });
        element.addEventListener("click", (event) => {
          event.stopPropagation();
          if (dragged) {
            dragged = false;
            return;
          }
          handlers.current.onSelect(w.id);
        });
        markers.current.set(w.id, m);
        marker = m;
      }
      const pos = marker.getLngLat();
      if (pos.lng !== w.lon || pos.lat !== w.lat) marker.setLngLat([w.lon, w.lat]);
      const element = marker.getElement();
      // classList, not className: MapLibre keeps its own marker classes on it
      for (const k of KINDS) element.classList.toggle(`is-${k}`, k === w.kind);
      element.setAttribute("aria-label", aria);
      element.setAttribute("aria-pressed", String(w.id === selected));
      const [shape, label] = Array.from(element.children);
      if (shape && shape.textContent !== kind.letter) shape.textContent = kind.letter;
      if (label && label.textContent !== text) label.textContent = text;
    });
    for (const [id, marker] of markers.current) {
      if (seen.has(id)) continue;
      marker.remove();
      markers.current.delete(id);
    }
  }, [waypoints, route, selected, ready, t]);

  return (
    <div className="map-view mission-map">
      <div ref={container} className="map-canvas" />
      <div className="map-ctrls">
        <div className="group" role="group" aria-label={t("zoom")}>
          <button type="button" className="btn btn-icon" aria-label={t("zoomIn")} onClick={() => map.current?.zoomIn()}>
            <Icon name="plus" />
          </button>
          <button type="button" className="btn btn-icon" aria-label={t("zoomOut")} onClick={() => map.current?.zoomOut()}>
            <Icon name="minus" />
          </button>
        </div>
        <button
          type="button"
          className="btn btn-icon"
          aria-label={waypoints.length ? t("showAllWaypoints") : t("showAllRegions")}
          title={waypoints.length ? t("showAllWaypoints") : t("showAllRegions")}
          onClick={() => map.current && fit(map.current, true)}
        >
          <Icon name="fit" />
        </button>
      </div>
    </div>
  );
}
