import * as React from "react";
import { flushSync } from "react-dom";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router";
import { prepareOfflineApp } from "../pwa";
import { syncTheme } from "../theme";
import { MARK, app, handOverQuery, hasQueryOwner, html, leave, mount, newerBuild, setRouterNavigate, shown } from "../ui";
import { scheduleFocusMove } from "./useLegacyView";

const LandingRoute = React.lazy(() => import("../features/routes/LandingRoute"));
const LendingRoute = React.lazy(() => import("../features/routes/LendingRoute"));
const PrintRoute = React.lazy(() => import("../features/routes/PrintRoute"));
const SelfServiceRoute = React.lazy(() => import("../features/routes/SelfServiceRoute"));
const StaffLoginRoute = React.lazy(() => import("../features/routes/StaffLoginRoute"));
const HomeRoute = React.lazy(() => import("../features/routes/HomeRoute"));
const TeamRoute = React.lazy(() => import("../features/routes/TeamRoute"));
const ItemsRoute = React.lazy(() => import("../features/routes/ItemsRoute"));
const CatalogueRoute = React.lazy(() => import("../features/routes/CatalogueRoute"));
const LocationsRoute = React.lazy(() => import("../features/routes/LocationsRoute"));
const KitsRoute = React.lazy(() => import("../features/routes/KitsRoute"));
const StockRoute = React.lazy(() => import("../features/routes/StockRoute"));
const LoansRoute = React.lazy(() => import("../features/routes/LoansRoute"));
const SelfServiceReviewRoute = React.lazy(() => import("../features/routes/SelfServiceReviewRoute"));
const AttentionRoute = React.lazy(() => import("../features/routes/AttentionRoute"));
const AssistRoute = React.lazy(() => import("../features/routes/AssistRoute"));
const ActivityRoute = React.lazy(() => import("../features/routes/ActivityRoute"));
const OperationsRoute = React.lazy(() => import("../features/routes/OperationsRoute"));
const AdminSystemRoute = React.lazy(() => import("../features/routes/AdminSystemRoute"));
const AdminSelfServiceRoute = React.lazy(() => import("../features/routes/AdminSelfServiceRoute"));
const AdminCatalogRoute = React.lazy(() => import("../features/routes/AdminCatalogRoute"));
const AdminStaffRoute = React.lazy(() => import("../features/routes/AdminStaffRoute"));
const AdminAccountabilityRoute = React.lazy(() => import("../features/routes/AdminAccountabilityRoute"));
const AdminDirectoryRoute = React.lazy(() => import("../features/routes/AdminDirectoryRoute"));
const AccountRoute = React.lazy(() => import("../features/routes/AccountRoute"));
const NotFoundRoute = React.lazy(() => import("../features/routes/NotFoundRoute"));
const OfflineRoute = React.lazy(() => import("../features/routes/OfflineRoute"));

const CATALOG_PAGE = document.documentElement.dataset.app === "catalog";
const catalogRoute = (path: string) => path === "/staff/catalogue";
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as { standalone?: boolean }).standalone === true;

const staffPlaceholder = html`<header class="app-bar"><div class="app-bar__inner"><span class="app-bar__brand" aria-hidden="true"><span>${MARK}</span></span></div></header>
  <main id="main-content" class="app-main" aria-busy="true"><div class="page-header"><span class="skeleton skeleton--heading"></span></div><div class="skeleton skeleton--block"></div></main>`;

const pageSkeleton = html`<header class="page-header" aria-hidden="true"><div class="page-header__title"><span class="skeleton skeleton--heading"></span><span class="skeleton skeleton--text"></span></div></header>
  <div class="views views--loading" aria-hidden="true"><span class="skeleton skeleton--text"></span><span class="skeleton skeleton--text"></span><span class="skeleton skeleton--text"></span></div>
  <div class="data-table-wrap" aria-hidden="true">${Array.from({ length: 8 }, () => html`<div class="skeleton-row"><span class="skeleton skeleton--text"></span><span class="skeleton skeleton--num"></span></div>`)}</div>
  <p class="visually-hidden" role="status">Loading</p>`;

const sectionSkeleton = html`<div class="data-table-wrap" aria-hidden="true">${Array.from({ length: 6 }, () => html`<div class="skeleton-row"><span class="skeleton skeleton--text"></span><span class="skeleton skeleton--num"></span></div>`)}</div>
  <p class="visually-hidden" role="status">Loading</p>`;

function showNextPage(path: string): void {
  const main = document.querySelector<HTMLElement>("#main-content.app-main");
  if (!main || !document.querySelector(".app-bar")) return;
  leave();
  for (const link of document.querySelectorAll<HTMLAnchorElement>(".app-nav__link[href]")) {
    if (link.getAttribute("href") === path) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  main.setAttribute("aria-busy", "true");
  const tabs = main.querySelector<HTMLElement>(":scope > .subnav");
  const tab = tabs
    ? [...tabs.querySelectorAll<HTMLAnchorElement>("a[href]")].find((link) => link.getAttribute("href") === path)
    : undefined;
  if (!tabs || !tab) {
    mount(main, pageSkeleton);
    return;
  }
  for (const link of tabs.querySelectorAll("a[href]")) {
    if (link === tab) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  while (tabs.nextSibling) tabs.nextSibling.remove();
  for (const part of main.querySelectorAll<HTMLElement>(":scope > .page-header p, :scope > .page-header .page-header__actions")) {
    part.inert = true;
    part.style.visibility = "hidden";
  }
  tabs.insertAdjacentHTML("afterend", sectionSkeleton.value);
}

const RELOAD_GUARD_KEY = "reloaded-for-update";
const RELOAD_COOLDOWN_KEY = "reloaded-for-update-at";
const RELOAD_COOLDOWN_MS = 30_000;

function canReloadForUpdate(): boolean {
  try {
    if (sessionStorage.getItem(RELOAD_GUARD_KEY)) return false;
    const last = Number(sessionStorage.getItem(RELOAD_COOLDOWN_KEY) ?? "0");
    if (Number.isFinite(last) && last > 0 && Date.now() - last < RELOAD_COOLDOWN_MS) return false;
    return true;
  } catch {
    return false;
  }
}

async function activateWaitingWorker(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg) return;
    if (reg.waiting) {
      reg.waiting.postMessage({ type: "SKIP_WAITING" });
      await new Promise((resolve) => setTimeout(resolve, 150));
      return;
    }
    await Promise.race([
      reg.update().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 1500))
    ]);
    const refreshed = await navigator.serviceWorker.getRegistration();
    if (refreshed?.waiting) {
      refreshed.waiting.postMessage({ type: "SKIP_WAITING" });
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  } catch {
    // Ignore service worker update errors; proceed with reload fallback.
  }
}

class RouteErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    if (!document.querySelector("#app")) return;
    if (navigator.onLine && canReloadForUpdate()) {
      void fetch("/", { cache: "no-store", signal: AbortSignal.timeout(5_000) })
        .then(async (res) => {
          if (res.ok && document.querySelector("#app") && canReloadForUpdate()) {
            try {
              sessionStorage.setItem(RELOAD_GUARD_KEY, "1");
              sessionStorage.setItem(RELOAD_COOLDOWN_KEY, String(Date.now()));
            } catch {
              return;
            }
            await activateWaitingWorker();
            window.location.reload();
          }
        })
        .catch(() => undefined);
    }
  }

  render() {
    if (this.state.failed) {
      return (
        <React.Suspense fallback={null}>
          <OfflineRoute />
        </React.Suspense>
      );
    }
    return this.props.children;
  }
}

function RouterController({ onReady }: { onReady?: () => void }) {
  const location = useLocation();
  const rrNavigate = useNavigate();
  const loadedRef = React.useRef(false);
  const navigateRef = React.useRef(rrNavigate);
  const onReadyRef = React.useRef(onReady);
  navigateRef.current = rrNavigate;
  onReadyRef.current = onReady;

  React.useLayoutEffect(() => {
    setRouterNavigate((to, options) => {
      const targetPath = new URL(to, window.location.origin).pathname.replace(/\/+$/, "") || "/";
      const currentPath = window.location.pathname.replace(/\/+$/, "") || "/";
      if (targetPath === currentPath && hasQueryOwner()) {
        try {
          flushSync(() => navigateRef.current(to, options));
          return;
        } catch {
          // Fall back to standard navigate if invoked during an active React render/effect.
        }
      }
      navigateRef.current(to, options);
    });
    onReadyRef.current?.();
    return () => setRouterNavigate(null);
  }, []);

  const rawPath = location.pathname.replace(/\/+$/, "") || "/";
  const prevPathRef = React.useRef<string>(rawPath);
  const [routeRevision, setRouteRevision] = React.useState(0);

  // Synchronous pre-render checks for theme, catalog page reload, and build reload.
  syncTheme(rawPath);
  if (rawPath === "/self-service" || catalogRoute(rawPath)) prepareOfflineApp();

  React.useLayoutEffect(() => {
    const first = !loadedRef.current;
    loadedRef.current = true;
    const moveFocus = !first && window.self === window.top;
    const focusedBefore = document.activeElement;

    const address = location.pathname + location.search;
    const samePath = prevPathRef.current === rawPath;
    if (samePath && address === shown.address) {
      handOverQuery();
      return;
    }
    if (samePath && handOverQuery()) {
      shown.address = address;
      return;
    }
    if (samePath && !first) setRouteRevision((revision) => revision + 1);
    prevPathRef.current = rawPath;
    shown.address = address;

    if (catalogRoute(rawPath) !== CATALOG_PAGE && navigator.onLine && sessionStorage.getItem("reloaded-for-page") !== rawPath) {
      sessionStorage.setItem("reloaded-for-page", rawPath);
      window.location.reload();
      return;
    }
    sessionStorage.removeItem("reloaded-for-page");

    const newer = !first && rawPath.startsWith("/staff/") ? newerBuild() : null;
    if (newer) {
      sessionStorage.setItem("reloaded-for-build", newer);
      window.location.reload();
      return;
    }

    if (first && rawPath.startsWith("/staff/") && !app.childElementCount) {
      mount(app, staffPlaceholder);
    } else if (!first && rawPath.startsWith("/staff/") && !catalogRoute(rawPath)) {
      showNextPage(rawPath);
    }

    window.scrollTo(0, 0);
    if (moveFocus) scheduleFocusMove(focusedBefore);
  }, [rawPath, location.key, location.pathname, location.search, rrNavigate]);

  const staffOffline = !navigator.onLine && (rawPath === "/staff" || rawPath.startsWith("/staff/")) && !catalogRoute(rawPath);
  const legacyAudit = catalogRoute(rawPath) && !isStandalone()
    ? new URLSearchParams(location.search).get("audit")
    : null;
  const validLegacyAudit = legacyAudit && /^LA-[A-Za-z0-9-]+$/.test(legacyAudit) ? legacyAudit : null;
  if (staffOffline) {
    return (
      <React.Suspense fallback={null}>
        <OfflineRoute />
      </React.Suspense>
    );
  }

  return (
    <RouteErrorBoundary key={`${rawPath}:${routeRevision}`}>
      <React.Suspense fallback={null}>
        <Routes>
          <Route path="/" element={<LandingRoute />} />
          <Route path="/lending" element={<LendingRoute />} />
          <Route path="/print" element={<PrintRoute />} />
          <Route path="/self-service" element={<SelfServiceRoute />} />
          <Route path="/staff" element={<StaffLoginRoute />} />
          <Route path="/staff/home" element={<HomeRoute />} />
          <Route path="/staff/team" element={<TeamRoute />} />
          <Route path="/staff/items" element={<ItemsRoute />} />
          <Route path="/staff/inventory" element={<Navigate to="/staff/items" replace />} />
          <Route path="/staff/catalogue" element={validLegacyAudit ? <Navigate to={`/staff/locations?check=${validLegacyAudit}`} replace /> : <CatalogueRoute />} />
          <Route path="/staff/locations" element={<LocationsRoute />} />
          <Route path="/staff/kits" element={<KitsRoute />} />
          <Route path="/staff/stock" element={<StockRoute />} />
          <Route path="/staff/loans" element={<LoansRoute />} />
          <Route path="/staff/self-service" element={<SelfServiceReviewRoute />} />
          <Route path="/staff/attention" element={<AttentionRoute />} />
          <Route path="/staff/assist" element={<AssistRoute />} />
          <Route path="/staff/activity" element={<ActivityRoute />} />
          <Route path="/staff/operations" element={<OperationsRoute />} />
          <Route path="/staff/admin" element={<AdminSystemRoute />} />
          <Route path="/staff/admin/self-service" element={<AdminSelfServiceRoute />} />
          <Route path="/staff/admin/catalog" element={<AdminCatalogRoute />} />
          <Route path="/staff/admin/staff" element={<AdminStaffRoute />} />
          <Route path="/staff/admin/accountability" element={<AdminAccountabilityRoute />} />
          <Route path="/staff/admin/directory" element={<AdminDirectoryRoute />} />
          <Route path="/staff/account" element={<AccountRoute />} />
          <Route path="/staff/*" element={<Navigate to="/staff/home" replace />} />
          <Route path="*" element={<NotFoundRoute />} />
        </Routes>
      </React.Suspense>
    </RouteErrorBoundary>
  );
}

export function AppRouter({ onReady }: { initialPath?: string; onReady?: () => void }) {
  return (
    <BrowserRouter>
      <RouterController onReady={onReady} />
    </BrowserRouter>
  );
}
