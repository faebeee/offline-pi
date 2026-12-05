import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { AuthGate } from "../app/auth";
import { AlertWatcher } from "../features/home/alerts";
import { Boot } from "../app/Boot";
import { CommandMenuProvider } from "../app/CommandMenu";
import { StripProvider } from "../app/strip";
import { Screen } from "../app/Screen";
import { Banner, Illustration } from "../ui/outpost";
import { useT } from "../app/i18n";
import { frameMessages } from "../app/messages";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Root,
  notFoundComponent: NotFound,
});

/** Pages without a login: the captive portal's welcome page (features/connect/WelcomeScreen). */
const PUBLIC_PAGES = new Set(["/welcome"]);

/**
 * The Outpost frame: the status strip (the same on every screen) stays,
 * screens change below it; ⌘K opens the go-to menu (CommandMenu). All of
 * it behind the login (AuthGate), except PUBLIC_PAGES.
 */
function Root() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  if (PUBLIC_PAGES.has(path)) {
    return (
      <div className="frame">
        <Outlet />
      </div>
    );
  }
  return (
    <div className="frame">
      <AuthGate>
        <StripProvider>
          <CommandMenuProvider>
            <Outlet />
          </CommandMenuProvider>
          <AlertWatcher />
        </StripProvider>
      </AuthGate>
      <Boot />
    </div>
  );
}

function NotFound() {
  const t = useT(frameMessages);
  return (
    <Screen module="home" title={t("notFound")}>
      <Illustration name="lost" className="gate-art" />
      <Banner tone="info" title={t("notFoundBody")} action={<Link to="/" className="btn">{t("home")}</Link>} />
    </Screen>
  );
}
