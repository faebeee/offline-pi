import { createFileRoute } from "@tanstack/react-router";
import { SuppliesScreen } from "../features/supplies/SuppliesScreen";

type Search = { item?: number };

/** Supplies: the household's emergency stock, expiry dates and days of water. */
export const Route = createFileRoute("/supplies")({
  // ?item=<id>: an item to point at (the overall search)
  validateSearch: (search: Record<string, unknown>): Search => {
    const item = Number(search.item);
    return Number.isInteger(item) && item > 0 ? { item } : {};
  },
  component: SuppliesRoute,
});

function SuppliesRoute() {
  const { item } = Route.useSearch();
  return <SuppliesScreen item={item} />;
}
