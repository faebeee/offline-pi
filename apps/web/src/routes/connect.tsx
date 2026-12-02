import { createFileRoute } from "@tanstack/react-router";
import { ConnectScreen } from "../features/connect/ConnectScreen";

/** Connect: QR codes to get a phone onto Outpost, and the secure connection. */
export const Route = createFileRoute("/connect")({ component: ConnectScreen });
