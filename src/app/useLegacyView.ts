import * as React from "react";
import { leave } from "../ui";
import { consumeInitialPainted } from "./initialPainted";

let pendingFocus: { before: Element | null } | null = null;

export function scheduleFocusMove(before: Element | null): void {
  pendingFocus = { before };
}

function flushFocusMove(): void {
  if (!pendingFocus) return;
  const { before } = pendingFocus;
  pendingFocus = null;
  window.requestAnimationFrame(() => {
    const main = document.querySelector<HTMLElement>("#main-content");
    const focused = document.activeElement;
    if (main && focused && focused !== before && focused !== main && main.contains(focused)) return;
    main?.setAttribute("tabindex", "-1");
    main?.focus({ preventScroll: true });
  });
}

/**
 * Runs a page view initializer inside a React Router route component and
 * cleans up registered `onLeave` listeners when React Router unmounts the route.
 */
export function useLegacyView(
  run: () => void | Promise<void>,
  initialPaintedPath?: string,
  clearReloadGuard = true
): void {
  const runRef = React.useRef(run);
  runRef.current = run;
  const paintedRef = React.useRef(initialPaintedPath);
  const clearGuardRef = React.useRef(clearReloadGuard);
  clearGuardRef.current = clearReloadGuard;
  React.useEffect(() => {
    let active = true;
    const alreadyPainted = paintedRef.current ? consumeInitialPainted(paintedRef.current) : false;
    paintedRef.current = undefined;
    if (!alreadyPainted) {
      leave();
      Promise.resolve(runRef.current())
        .then(() => {
          if (!active) return;
          if (clearGuardRef.current) {
            try { sessionStorage.removeItem("reloaded-for-update"); } catch { /* ignore storage errors */ }
          }
          flushFocusMove();
        })
        .catch((err) => {
          if (!active) return;
          console.error(err);
        });
    } else if (clearGuardRef.current) {
      try { sessionStorage.removeItem("reloaded-for-update"); } catch { /* ignore storage errors */ }
    }
    return () => {
      active = false;
      leave();
    };
  }, []);
}
