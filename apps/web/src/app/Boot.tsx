import { useEffect, useState } from "react";
import { Illustration } from "../ui/outpost";
import { useT } from "./i18n";
import { frameMessages } from "./messages";

const KEY = "outpost.booted";

function seen(): boolean {
  try {
    return sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * The terminal powering up: a short boot screen once per browser session
 * (DESIGN.md 0.6). It never blocks: it fades by itself after ~1.5 s, a tap
 * or key ends it, and it is skipped with reduced motion or motion-off.
 */
export function Boot() {
  const t = useT(frameMessages);
  const [show, setShow] = useState(
    () =>
      !seen() &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
      !document.documentElement.classList.contains("motion-off"),
  );

  useEffect(() => {
    if (!show) return;
    try {
      sessionStorage.setItem(KEY, "1");
    } catch {
      // private mode: it shows again next time, that's all
    }
    const done = () => setShow(false);
    const timer = window.setTimeout(done, 1800);
    window.addEventListener("keydown", done);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", done);
    };
  }, [show]);

  if (!show) return null;
  return (
    <div className="boot grid-bg" aria-hidden="true" onClick={() => setShow(false)}>
      <div className="boot-inner">
        <Illustration name="generic" />
        <p className="boot-name">Outpost</p>
        <ul className="boot-lines">
          <li>
            {t("bootTerminal")} <b>{t("bootLoaded")}</b>
          </li>
          <li>
            {t("bootRuns")} <b>{t("bootThisPi")}</b>
          </li>
          <li>
            {t("bootInternet")} <b>{t("bootNotRequired")}</b>
          </li>
          <li>
            {t("bootCore")} <b>{t("bootOpening")}</b>
          </li>
        </ul>
      </div>
    </div>
  );
}
