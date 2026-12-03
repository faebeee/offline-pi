import type { MissionWaypoint } from "@outpost/api-client";
import { Marker, Popup, type Map as MapLibreMap } from "../../app/maplibre";
import { KIND_INFO, STATUS_INFO } from "../missions/lib";
import "../missions/markers.css";
import { translate } from "../../app/i18n";
import { mapsMessages } from "./messages";

/**
 * The Maps screen's mission layer: the waypoints of every open mission
 * (planning, ready, active) as DOM markers, styled like on the mission's
 * own map (kind letter and colour). Not draggable here: missions are
 * edited on the Missions screen. A tap opens a popup with the waypoint and
 * a link to its mission. DOM markers survive a style change (theme).
 */
export class MissionLayer {
  private readonly markers = new Map<string, Marker>();
  private popup: Popup | null = null;

  constructor(
    private readonly map: MapLibreMap,
    private readonly onOpen: (missionId: string) => void,
  ) {}

  /** Shows WAYPOINTS (an empty list hides the layer). */
  set(waypoints: MissionWaypoint[]): void {
    const seen = new Set<string>();
    for (const w of waypoints) {
      const key = `${w.missionId}:${w.id}`;
      seen.add(key);
      const kind = KIND_INFO[w.kind] ?? KIND_INFO.other;
      const text = `${w.missionTitle}: ${w.route ? `${w.index + 1} · ` : ""}${w.name}`;
      let marker = this.markers.get(key);
      if (!marker) {
        const element = document.createElement("button");
        element.type = "button";
        element.className = "mk mission-mk mission-layer-mk";
        const shape = document.createElement("span");
        shape.className = "mk-shape mission-mk-shape";
        const label = document.createElement("span");
        label.className = "mk-label";
        element.append(shape, label);
        marker = new Marker({ element, anchor: "top", offset: [0, -11] }).setLngLat([w.lon, w.lat]).addTo(this.map);
        element.addEventListener("click", (event) => {
          event.stopPropagation();
          this.open(key);
        });
        this.markers.set(key, marker);
      }
      marker.setLngLat([w.lon, w.lat]);
      const element = marker.getElement();
      (element as HTMLElement & { _wp?: MissionWaypoint })._wp = w;
      element.setAttribute("aria-label", translate(mapsMessages)("wpLabel", { mission: w.missionTitle, kind: kind.label, name: w.name }));
      const shape = element.querySelector(".mission-mk-shape");
      if (shape) shape.textContent = kind.letter;
      const label = element.querySelector(".mk-label");
      if (label && label.textContent !== text) label.textContent = text;
      // classList, not className: MapLibre keeps its own marker classes on it
      for (const k of Object.keys(KIND_INFO)) element.classList.toggle(`is-${k}`, k === w.kind);
    }
    for (const [key, marker] of this.markers) {
      if (seen.has(key)) continue;
      marker.remove();
      this.markers.delete(key);
    }
    if (this.popup && !seen.has(this.popupKey)) this.closePopup();
  }

  private popupKey = "";

  /** A popup built from text nodes only (names and notes are user text). */
  private open(key: string): void {
    const marker = this.markers.get(key);
    const w = (marker?.getElement() as (HTMLElement & { _wp?: MissionWaypoint }) | undefined)?._wp;
    if (!marker || !w) return;
    this.closePopup();
    const root = document.createElement("div");
    root.className = "mission-popup";
    const title = document.createElement("strong");
    title.textContent = w.name;
    const meta = document.createElement("span");
    meta.className = "label";
    const t = translate(mapsMessages);
    meta.textContent = `${KIND_INFO[w.kind]?.label ?? t("waypoint")}${w.route ? ` · ${t("stop", { n: w.index + 1 })}` : ""}`;
    const mission = document.createElement("span");
    mission.className = "body-sm";
    mission.textContent = t("missionLine", { title: w.missionTitle, status: STATUS_INFO[w.status]?.label ?? w.status });
    root.append(title, meta, mission);
    if (w.note) {
      const note = document.createElement("span");
      note.className = "body-sm fg2";
      note.textContent = w.note;
      root.append(note);
    }
    const link = document.createElement("button");
    link.type = "button";
    link.className = "btn btn-sm";
    link.textContent = t("openMission");
    link.addEventListener("click", () => this.onOpen(w.missionId));
    root.append(link);
    this.popupKey = key;
    this.popup = new Popup({ offset: 18, closeButton: true, maxWidth: "260px" }).setLngLat([w.lon, w.lat]).setDOMContent(root).addTo(this.map);
  }

  private closePopup(): void {
    this.popup?.remove();
    this.popup = null;
    this.popupKey = "";
  }

  remove(): void {
    this.closePopup();
    for (const marker of this.markers.values()) marker.remove();
    this.markers.clear();
  }
}
