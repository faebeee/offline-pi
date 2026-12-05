// The documentation page (docs.html): every page of docs/ is in the HTML
// already (docs-plugin.ts), readable one after the other without
// JavaScript. This shows one page at a time: the one the address points
// at (#installation/os-image, #installation/install--options), marks it
// in the navigation and follows links between pages.
import { initPage } from "./common";

initPage();

const pages = [...document.querySelectorAll<HTMLElement>(".lp-doc-page")];
const navLinks = [...document.querySelectorAll<HTMLAnchorElement>(".lp-docs-nav a")];
const baseTitle = document.title;
document.documentElement.classList.add("lp-docs-js");

function show(hash: string, scroll: boolean): void {
  const id = decodeURIComponent(hash.replace(/^#/, ""));
  const target = (id && document.getElementById(id)) || null;
  const page = (target?.closest<HTMLElement>(".lp-doc-page") ?? pages[0]) || null;
  if (!page) return;
  for (const p of pages) p.classList.toggle("is-current", p === page);
  for (const a of navLinks) {
    const current = a.getAttribute("href") === `#${page.id}`;
    a.classList.toggle("is-current", current);
    if (current) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  document.title = `${page.dataset.title} · ${baseTitle}`;
  document.querySelector(".lp-docs")?.classList.remove("nav-open");
  if (!scroll) return;
  // at once: the page just changed under it, a smooth scroll would start from elsewhere
  if (target && target !== page) target.scrollIntoView({ block: "start", behavior: "instant" });
  else window.scrollTo({ top: 0, behavior: "instant" });
}

window.addEventListener("hashchange", () => show(location.hash, true));
show(location.hash, location.hash !== "");

// on a phone the navigation folds away behind a button
document.querySelector<HTMLButtonElement>("[data-docs-nav-toggle]")?.addEventListener("click", () => {
  document.querySelector(".lp-docs")?.classList.toggle("nav-open");
});

