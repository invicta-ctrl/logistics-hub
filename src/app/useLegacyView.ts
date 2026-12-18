import * as React from "react";
import { leave } from "../ui";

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
export function useLegacyView(run: () => void | Promise<void>, skipInitial = false): void {
  const runRef = React.useRef(run);
  runRef.current = run;
  const skipRef = React.useRef(skipInitial);
  React.useEffect(() => {
    let active = true;
    if (!skipRef.current) {
      leave();
      Promise.resolve(runRef.current())
        .then(() => {
          if (active) flushFocusMove();
        })
        .catch((err) => {
          if (!active) return;
          console.error(err);
        });
    }
    skipRef.current = false;
    return () => {
      active = false;
      leave();
    };
  }, []);
}
