import { loadSession, shell } from "./staff-shell";
import { html } from "./ui";

export async function teamWorkspace(): Promise<void> {
  const session = await loadSession("team");
  if (!session) return;
  document.title = "Team · Logistics Hub";
  shell(session, "team", html`<div id="react-team-root"></div>`);
  const host = document.querySelector<HTMLElement>("#react-team-root");
  if (!host) return;
  const { mountReactRoute } = await import("./app/react-staff");
  mountReactRoute(host, "/staff/team", session);
}
