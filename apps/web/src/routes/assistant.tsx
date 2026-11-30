import { createFileRoute } from "@tanstack/react-router";
import { AssistantScreen } from "../features/assistant/AssistantScreen";

export const Route = createFileRoute("/assistant")({ component: AssistantScreen });
