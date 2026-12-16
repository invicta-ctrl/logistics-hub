import "../styles/tailwind.css";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { Skeleton } from "../components/ui/skeleton";
import { type Session } from "../staff-shell";
import { onLeave } from "../ui";

const TeamPage = React.lazy(() => import("../features/team/TeamPage").then((m) => ({ default: m.TeamPage })));
const AssistPage = React.lazy(() => import("../features/assist/AssistPage").then((m) => ({ default: m.AssistPage })));

function WorkspaceFallback() {
  return (
    <div className="space-y-4 py-2">
      <Skeleton className="h-10 w-56" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

/**
 * Mounts a React 19 + React Router 8 workspace into a shell container and unmounts
 * automatically when the staff shell navigates away.
 */
export function mountReactRoute(container: HTMLElement, path: string, session: Session): () => void {
  const root = createRoot(container);
  root.render(
    <React.StrictMode>
      <MemoryRouter initialEntries={[path]}>
        <React.Suspense fallback={<WorkspaceFallback />}>
          <Routes>
            <Route path="/staff/team" element={<TeamPage session={session} />} />
            <Route path="/staff/assist" element={<AssistPage />} />
          </Routes>
        </React.Suspense>
      </MemoryRouter>
    </React.StrictMode>
  );
  const cleanup = () => root.unmount();
  onLeave(cleanup);
  return cleanup;
}

/**
 * Mounts or updates a standalone React 19 + Tailwind + shadcn/ui component into a DOM host.
 */
const roots = new WeakMap<HTMLElement, Root>();
export function renderReactInto(container: HTMLElement, element: React.ReactNode): () => void {
  let root = roots.get(container);
  if (!root) {
    root = createRoot(container);
    roots.set(container, root);
    onLeave(() => {
      const r = roots.get(container);
      if (r) {
        r.unmount();
        roots.delete(container);
      }
    });
  }
  root.render(<React.StrictMode>{element}</React.StrictMode>);
  return () => {
    const r = roots.get(container);
    if (r) {
      r.unmount();
      roots.delete(container);
    }
  };
}
