import { createFileRoute } from "@tanstack/react-router";
import { HomeScreen } from "../features/home/HomeScreen";

/** Home: the dashboard (what needs a look, board, missions, supplies, notes) and every installed module. */
export const Route = createFileRoute("/")({ component: HomeScreen });
