import { createFileRoute } from "@tanstack/react-router";
import { BoardScreen } from "../features/board/BoardScreen";

type Search = { post?: number };

/** Board: news, needs, offers and check-ins of everyone on the Pi's network. */
export const Route = createFileRoute("/board")({
  // ?post=<id>: a post to point at (the overall search)
  validateSearch: (search: Record<string, unknown>): Search => {
    const post = Number(search.post);
    return Number.isInteger(post) && post > 0 ? { post } : {};
  },
  component: BoardRoute,
});

function BoardRoute() {
  const { post } = Route.useSearch();
  return <BoardScreen post={post} />;
}
