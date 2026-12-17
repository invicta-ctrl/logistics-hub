import * as React from "react";
import { loadSession, shell } from "./staff-shell";
import { html, prefetchLive } from "./ui";

export async function teamWorkspace(): Promise<void> {
  prefetchLive("/api/staff/team");
  const staffMod = import("./app/react-staff");
  const pageMod = import("./features/team/TeamPage");
  const session = await loadSession("team");
  if (!session) return;
  document.title = "Team · Logistics Hub";
  shell(session, "team", html`<div id="react-team-root"></div>`);
  const host = document.querySelector<HTMLElement>("#react-team-root");
  if (!host) return;
  const [{ mountReactRoute }, { TeamPage }] = await Promise.all([staffMod, pageMod]);
  if (!host.isConnected) return;
  mountReactRoute(host, "/staff/team", React.createElement(TeamPage, { session }));
}
