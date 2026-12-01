import { createFileRoute } from "@tanstack/react-router";
import { FilesScreen } from "../features/files/FilesScreen";

type Search = { path?: string; file?: string };

export const Route = createFileRoute("/files")({
  // ?path=Photos/2026: the folder shown, linkable
  // ?file=report.pdf: a file in it to point at (the QR code of a file)
  validateSearch: (search: Record<string, unknown>): Search => {
    const path = typeof search.path === "string" ? search.path.replace(/^\/+|\/+$/g, "") : "";
    const file = typeof search.file === "string" && search.file && !/[/\\]/.test(search.file) ? search.file : undefined;
    const out: Search = path && !path.split("/").some((p) => p === ".." || p === ".") ? { path } : {};
    if (file) out.file = file;
    return out;
  },
  component: FilesRoute,
});

/** Files: a shared folder on the Pi (upload, download, folders). */
function FilesRoute() {
  const { path, file } = Route.useSearch();
  return <FilesScreen path={path ?? ""} file={file} />;
}
