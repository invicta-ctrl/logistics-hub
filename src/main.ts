import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/newsreader/latin-400.css";
import "@fontsource/newsreader/latin-500.css";
import "./styles.css";
import { startPwa } from "./pwa";
import { startTheme, syncTheme } from "./theme";
import { handOverQuery, navigate, shown, toast } from "./ui";
import { holdMove } from "./unsaved";
import { setInitialPainted } from "./app/initialPainted";

const initialPath = window.location.pathname.replace(/\/+$/, "") || "/";
let routerReady = false;
let routerPromise: Promise<void> | null = null;

function ensureRouter(paintedInitial?: string): Promise<void> {
  if (routerPromise) return routerPromise;
  routerPromise = Promise.all([
    import("react"),
    import("react-dom/client"),
    import("./app/AppRouter")
  ]).then(([React, { createRoot }, { AppRouter }]) => new Promise<void>((resolve) => {
    if (!document.querySelector("#app")) {
      resolve();
      return;
    }
    setInitialPainted(paintedInitial);
    const routerHost = document.createElement("div");
    routerHost.id = "router-host";
    routerHost.setAttribute("aria-hidden", "true");
    routerHost.style.display = "contents";
    document.body.append(routerHost);
    createRoot(routerHost).render(React.createElement(AppRouter, {
      onReady: () => {
        routerReady = true;
        resolve();
      }
    }));
  })).catch((err) => {
    routerPromise = null;
    if (document.querySelector("#app")) console.error(err);
  });
  return routerPromise;
}

// Delegated listener turns same-origin data-route links into React Router client-side navigation.
document.addEventListener("click", (event) => {
  const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[data-route]");
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target) return;
  event.preventDefault();
  if (link.pathname !== window.location.pathname || link.search !== window.location.search) {
    const dest = link.pathname + link.search;
    if (routerReady) navigate(dest);
    else void ensureRouter(initialPath).then(() => navigate(dest));
  }
});

// Warm React Router on first hover/focus of any route link when on fast-painted public pages.
const warmRouter = (event: Event) => {
  if (routerPromise) return;
  if ((event.target as Element).closest?.("a[data-route], form.hero__find")) {
    void ensureRouter(initialPath);
  }
};
document.addEventListener("pointerover", warmRouter, { passive: true });
document.addEventListener("pointerdown", warmRouter, { passive: true });
document.addEventListener("touchstart", warmRouter, { passive: true });
document.addEventListener("focusin", warmRouter, { passive: true });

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

window.addEventListener("popstate", (event) => {
  if (holdMove(event)) return;
  if (!routerReady) {
    const currentPath = window.location.pathname.replace(/\/+$/, "") || "/";
    if (currentPath === initialPath && handOverQuery()) {
      shown.address = window.location.pathname + window.location.search;
      return;
    }
    void ensureRouter(initialPath);
  }
});

startTheme();
startPwa();
syncTheme(initialPath);

if (initialPath === "/") {
  void import("./public-landing").then(({ landing }) => landing());
} else if (initialPath === "/lending") {
  void import("./public").then(({ lending }) => lending());
} else if (initialPath === "/print" || initialPath === "/print.html") {
  void import("./print-app").then(({ printingPage }) => printingPage());
} else {
  void ensureRouter();
}
