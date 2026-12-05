import { useMapsPois, useMapsRegions, useMissionsWaypoints, type MissionWaypoint, type Poi } from "@outpost/api-client";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useT } from "../../app/i18n";
import { LngLatBounds, Map as MapLibreMap, Marker } from "../../app/maplibre";
import { Icon, useThemeMode } from "../../ui/outpost";
import { allStyleUrl, unionBbox } from "../maps/lib";
import { MissionLayer } from "../maps/missionLayer";
import { isRunning, useModule } from "../modules/useModules";
import { homeMessages } from "./messages";

/** How far the map zooms in on a few points close together. */
const FIT_MAX_ZOOM = 14;

/**
 * The situation: the offline map with every saved place and the waypoints
 * of open missions, framed on them (or on the downloaded regions). Pan and
 * zoom with two fingers or Ctrl + wheel, so the page still scrolls; a tap
 * on a place or waypoint opens it on its screen. Without Maps (not
 * installed, not running, no region yet) it says why instead.
 */
export function SituationMap() {
  const t = useT(homeMessages);
  const maps = useModule("maps");
  const running = isRunning(maps);
  const regions = useMapsRegions({ query: { enabled: running } });
  const pois = useMapsPois(undefined, { query: { enabled: running, refetchInterval: 30_000 } });
  const waypoints = useMissionsWaypoints({ query: { enabled: running, refetchInterval: 30_000 } });
  const placeList = pois.data?.pois ?? [];
  const waypointList = waypoints.data ?? [];

  let body;
  if (!maps?.installed) body = <p className="help dash-map-note">{t("mapOff")}</p>;
  else if (!running) body = <p className="help dash-map-note">{t("mapStopped")}</p>;
  else if (!regions.data) body = <p className="help dash-map-note">{t("mapLoading")}</p>;
  // showing a region needs only the region (the pmtiles tool is for downloads)
  else if (regions.data.regions.length === 0) body = <p className="help dash-map-note">{t("mapNoRegions")}</p>;
  else body = <MiniMap regions={regions.data.regions} pois={placeList} waypoints={waypointList} />;

  return (
    <section className="card dash-panel dash-map brackets" aria-labelledby="dash-map-title">
      <div className="card-head">
        <h2 className="h2" id="dash-map-title">
          {t("situation")}
        </h2>
        {maps?.installed && (
          <Link to="/maps" className="btn btn-ghost btn-sm">
            <Icon name="map" />
            {t("openMap")}
          </Link>
        )}
      </div>
      {body}
      {running && <span className="label">{t("mapCounts", { places: placeList.length, waypoints: waypointList.length })}</span>}
    </section>
  );
}

function MiniMap({ regions, pois, waypoints }: { regions: Parameters<typeof unionBbox>[0]; pois: Poi[]; waypoints: MissionWaypoint[] }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const layer = useRef<MissionLayer | null>(null);
  const markers = useRef<Marker[]>([]);
  const framed = useRef(false);
  const [ready, setReady] = useState(false);
  const theme = useThemeMode();
  const navigate = useNavigate();
  const go = useRef(navigate);
  go.current = navigate;
  const maxZoom = Math.max(...regions.map((r) => r.maxzoom)) + 2;

  useEffect(() => {
    if (!container.current) return;
    const instance = new MapLibreMap({
      container: container.current,
      style: allStyleUrl(theme),
      bounds: unionBbox(regions),
      fitBoundsOptions: { padding: 24 },
      maxZoom,
      attributionControl: false,
      cooperativeGestures: true,
    });
    instance.on("load", () => setReady(true));
    layer.current = new MissionLayer(instance, (id) => void go.current({ to: "/missions", search: { id } }));
    const resize = new ResizeObserver(() => instance.resize());
    resize.observe(container.current);
    map.current = instance;
    return () => {
      resize.disconnect();
      layer.current?.remove();
      layer.current = null;
      for (const m of markers.current) m.remove();
      markers.current = [];
      instance.remove();
      map.current = null;
      framed.current = false;
    };
    // created once; the theme effect below swaps the style
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    map.current?.setStyle(allStyleUrl(theme));
  }, [theme]);

  // places: plain markers (not draggable here), a tap opens the place on the map screen
  useEffect(() => {
    const instance = map.current;
    if (!instance) return;
    for (const m of markers.current) m.remove();
    markers.current = pois.map((p) => {
      const element = document.createElement("button");
      element.type = "button";
      element.className = "mk poi-mk";
      element.setAttribute("aria-label", p.name);
      const shape = document.createElement("span");
      shape.className = "mk-shape";
      const label = document.createElement("span");
      label.className = "mk-label";
      label.textContent = p.name;
      element.append(shape, label);
      element.addEventListener("click", (e) => {
        e.stopPropagation();
        void go.current({ to: "/maps", search: { place: p.id } });
      });
      return new Marker({ element, anchor: "top", offset: [0, -8] }).setLngLat([p.lon, p.lat]).addTo(instance);
    });
  }, [pois]);

  useEffect(() => layer.current?.set(waypoints), [waypoints]);

  // frame the places and waypoints once they are there (once: then it's the user's view)
  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready || framed.current) return;
    const points = [...pois.map((p) => [p.lon, p.lat] as [number, number]), ...waypoints.map((w) => [w.lon, w.lat] as [number, number])];
    if (!points.length) return;
    const bounds = new LngLatBounds(points[0], points[0]);
    for (const p of points) bounds.extend(p);
    instance.fitBounds(bounds, { padding: 48, maxZoom: FIT_MAX_ZOOM, duration: 0 });
    framed.current = true;
  }, [ready, pois, waypoints]);

  return <div ref={container} className="dash-map-canvas" />;
}
