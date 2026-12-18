import { useLegacyView } from "../../app/useLegacyView";
import { homeWorkspace } from "../../home-workspace";

export default function HomeRoute() {
  useLegacyView(() => homeWorkspace());
  return null;
}
