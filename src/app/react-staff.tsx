import "../styles/tailwind.css";
import * as React from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router";
import { onLeave } from "../ui";

export { renderReactInto } from "./react-mount";

/**
 * Mounts a React 19 + React Router 8 workspace into a shell container and unmounts
 * automatically when the staff shell navigates away.
 */
export function mountReactRoute(container: HTMLElement, path: string, element: React.ReactNode): () => void {
  const root = createRoot(container);
  root.render(
    <React.StrictMode>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="*" element={element} />
        </Routes>
      </MemoryRouter>
    </React.StrictMode>
  );
  const cleanup = () => root.unmount();
  onLeave(cleanup);
  return cleanup;
}
