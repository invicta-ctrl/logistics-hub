import { loadSession, shell } from "./staff-shell";
import { html } from "./ui";

export async function assistWorkspace(): Promise<void> {
  const session = await loadSession("assist");
  if (!session) return;
  document.title = "Assist · Logistics Hub";
  shell(session, "assist", html`<div id="react-assist-root"></div>`);
  const host = document.querySelector<HTMLElement>("#react-assist-root");
  if (!host) return;
  const { mountReactRoute } = await import("./app/react-staff");
  mountReactRoute(host, "/staff/assist", session);
}
