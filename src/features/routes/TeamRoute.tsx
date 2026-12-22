import { useLegacyView } from "../../app/useLegacyView";
import { teamWorkspace } from "../../team-workspace-ui";

export default function TeamRoute() {
  useLegacyView(() => teamWorkspace());
  return null;
}
