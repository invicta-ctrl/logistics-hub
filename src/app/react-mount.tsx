import "../styles/tailwind.css";
import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { onLeave } from "../ui";

const roots = new WeakMap<HTMLElement, Root>();

/**
 * Mounts or updates a standalone React 19 + Tailwind + shadcn/ui component into a DOM host
 * without pulling in react-router.
 */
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
