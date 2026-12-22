import { useLegacyView } from "../../app/useLegacyView";
import { assistWorkspace } from "../../assist-workspace";

export default function AssistRoute() {
  useLegacyView(() => assistWorkspace());
  return null;
}
