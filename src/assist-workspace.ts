import * as React from "react";
import { loadSession, shell } from "./staff-shell";
import { html, prefetchLive } from "./ui";

export async function assistWorkspace(): Promise<void> {
  prefetchLive("/api/staff/assist/consolidation");
  const staffMod = import("./app/react-staff");
  const pageMod = import("./features/assist/AssistPage");
  const session = await loadSession("assist");
  if (!session) return;
  document.title = "Assist · Logistics Hub";
  shell(session, "assist", html`<div id="react-assist-root"></div>`);
  const host = document.querySelector<HTMLElement>("#react-assist-root");
  if (!host) return;
  const [{ mountReactRoute }, { AssistPage }] = await Promise.all([staffMod, pageMod]);
  if (!host.isConnected) return;
  mountReactRoute(host, "/staff/assist", React.createElement(AssistPage));
}
