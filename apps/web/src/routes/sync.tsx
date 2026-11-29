import { createFileRoute } from "@tanstack/react-router";
import { AdminOnly } from "../app/AdminOnly";
import { SyncScreen } from "../features/sync/SyncScreen";

/** Sync: share data with other outposts, over the network or as a bundle (admins only). */
export const Route = createFileRoute("/sync")({
  component: () => (
    <AdminOnly id="sync">
      <SyncScreen />
    </AdminOnly>
  ),
});
