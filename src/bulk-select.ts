import * as React from "react";
import type { PlaceList } from "./catalogue-places";
import { type DockSelectedItem } from "./features/items/BatchDock";

/*
 * Quiet floating Batch Edit Dock (Items → Select). Delegates rendering to the React 19 + Tailwind + shadcn/ui
 * BatchDock component on first selection so zero extra JS/CSS is parsed until items are selected.
 */

export type Selected = DockSelectedItem;

export type BulkDeps = {
  selected: () => Selected[];
  places: () => PlaceList;
  categories: () => string[];
  refresh: () => Promise<void>;
  keepOnly: (ids: string[]) => void;
  clear: () => void;
};

export function bulkBar(bar: HTMLElement, _dialog: HTMLDialogElement | null, deps: BulkDeps): { draw: () => void } {
  let unmount: (() => void) | null = null;
  let seq = 0;

  const draw = () => {
    const items = deps.selected();
    bar.hidden = items.length === 0;
    if (!items.length) {
      unmount?.();
      unmount = null;
      return;
    }
    const callSeq = ++seq;
    void Promise.all([import("./app/react-staff"), import("./features/items/BatchDock")]).then(
      ([{ renderReactInto }, { BatchDock }]) => {
        if (callSeq !== seq || !bar.isConnected) return;
        unmount = renderReactInto(
          bar,
          React.createElement(BatchDock, {
            items,
            places: deps.places(),
            categories: deps.categories(),
            refresh: deps.refresh,
            keepOnly: deps.keepOnly,
            clear: deps.clear
          })
        );
      }
    );
  };

  return { draw };
}
