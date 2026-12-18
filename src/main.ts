import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/newsreader/latin-400.css";
import "@fontsource/newsreader/latin-500.css";
import "./styles.css";
import { landing, lending } from "./public";
import { startPwa } from "./pwa";
import { startTheme, syncTheme } from "./theme";
import { navigate, toast } from "./ui";
import { holdMove } from "./unsaved";

// Delegated listener turns same-origin data-route links into React Router client-side navigation.
document.addEventListener("click", (event) => {
  const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[data-route]");
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target) return;
  event.preventDefault();
  if (link.pathname !== window.location.pathname || link.search !== window.location.search) {
    navigate(link.pathname + link.search);
  }
});

// "/" jumps to the page's search field, as in most catalog and admin tools.
document.addEventListener("keydown", (event) => {
  if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target as HTMLElement;
  if (target.closest("input, textarea, select, [contenteditable=true]") || document.querySelector("dialog[open]")) return;
  const search = document.querySelector<HTMLInputElement>("[data-search]");
  if (!search) return;
  event.preventDefault();
  search.focus();
  search.select();
});

window.addEventListener("unhandledrejection", (event) => {
  console.error(event.reason);
  toast("Something went wrong. Please try again.", "error");
});

window.addEventListener("popstate", () => {
  if (holdMove()) return;
});

startTheme();
startPwa();

const initialPath = window.location.pathname.replace(/\/+$/, "") || "/";
syncTheme(initialPath);

const mountRouter = (paintedInitial?: string) => {
  void Promise.all([
    import("react"),
    import("react-dom/client"),
    import("./app/AppRouter")
  ]).then(([React, { createRoot }, { AppRouter }]) => {
    const routerHost = document.createElement("div");
    routerHost.id = "router-host";
    routerHost.hidden = true;
    document.body.append(routerHost);
    createRoot(routerHost).render(React.createElement(AppRouter, { initialPath: paintedInitial }));
  });
};

if (initialPath === "/") {
  landing();
  window.requestAnimationFrame(() => mountRouter("/"));
} else if (initialPath === "/lending") {
  void lending();
  window.requestAnimationFrame(() => mountRouter("/lending"));
} else {
  mountRouter();
}
