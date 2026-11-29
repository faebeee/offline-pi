import { createFileRoute } from "@tanstack/react-router";
import { NotesScreen } from "../features/notes/NotesScreen";

type Search = { id?: string };

export const Route = createFileRoute("/notes")({
  // ?id=<note id>: the open note, linkable
  validateSearch: (search: Record<string, unknown>): Search => {
    const id = typeof search.id === "string" ? search.id.toLowerCase() : "";
    return /^[0-9a-f-]{36}$/.test(id) ? { id } : {};
  },
  component: NotesRoute,
});

/** Notes: nested notes with simple formatting, shared per note with paired outposts. */
function NotesRoute() {
  const { id } = Route.useSearch();
  return <NotesScreen id={id ?? null} />;
}
