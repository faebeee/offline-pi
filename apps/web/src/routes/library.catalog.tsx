import { createFileRoute, Link } from "@tanstack/react-router";
import { Screen } from "../app/Screen";
import { Catalog, CatalogContext } from "../features/library/Catalog";
import { ModuleGate } from "../features/modules/ModuleGate";
import { Icon } from "../ui/outpost";
import { useT } from "../app/i18n";
import { libraryMessages } from "../features/library/messages";

type Search = { starter?: boolean };

export const Route = createFileRoute("/library/catalog")({
  // ?starter=true: tick the emergency starter set (from the library home)
  validateSearch: (search: Record<string, unknown>): Search =>
    search.starter === true || search.starter === "true" ? { starter: true } : {},
  component: CatalogScreen,
});

/** Library: choose which books to download (and which to delete). */
function CatalogScreen() {
  const t = useT(libraryMessages);
  const { starter } = Route.useSearch();
  return (
    <Screen
      module="knowledge"
      title={t("chooseBooks")}
      context={<CatalogContext />}
      actions={
        <Link to="/library" className="btn btn-icon" aria-label={t("backToLibrary")} title={t("library")}>
          <Icon name="back" />
        </Link>
      }
    >
      <ModuleGate id="knowledge">
        <Catalog starter={!!starter} />
      </ModuleGate>
    </Screen>
  );
}
