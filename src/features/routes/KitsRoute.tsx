import { useLegacyView } from "../../app/useLegacyView";
import { kitsWorkspace } from "../../kits-workspace";

export default function KitsRoute() {
  useLegacyView(() => kitsWorkspace());
  return null;
}
