import { createFileRoute } from "@tanstack/react-router";
import { WelcomeScreen } from "../features/connect/WelcomeScreen";

/** The captive portal's welcome page: phones that join the hotspot show it (no login). */
export const Route = createFileRoute("/welcome")({ component: WelcomeScreen });
