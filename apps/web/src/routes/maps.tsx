import { createFileRoute } from "@tanstack/react-router";
import { MapsScreen } from "../features/maps/MapsScreen";

type Search = { place?: string };

/** Maps: offline vector maps, regions and saved places. */
export const Route = createFileRoute("/maps")({
  // ?place=<id>: a saved place to show (the overall search)
  validateSearch: (search: Record<string, unknown>): Search =>
    typeof search.place === "string" && /^[\w-]{1,64}$/.test(search.place) ? { place: search.place } : {},
  component: MapsRoute,
});

function MapsRoute() {
  const { place } = Route.useSearch();
  return <MapsScreen place={place} />;
}
