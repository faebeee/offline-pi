import { createFileRoute } from "@tanstack/react-router";
import { MissionsScreen } from "../features/missions/MissionsScreen";

type Search = { id?: string };

export const Route = createFileRoute("/missions")({
  // ?id=<mission id>: the open mission, linkable
  validateSearch: (search: Record<string, unknown>): Search => {
    const id = typeof search.id === "string" ? search.id.toLowerCase() : "";
    return /^[0-9a-f-]{36}$/.test(id) ? { id } : {};
  },
  component: MissionsRoute,
});

/** Missions: plans with briefing, waypoints, timetable, team, checklist, comms and risks. */
function MissionsRoute() {
  const { id } = Route.useSearch();
  return <MissionsScreen id={id ?? null} />;
}
