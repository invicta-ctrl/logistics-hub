import { useLegacyView } from "../../app/useLegacyView";
import { activityWorkspace } from "../../activity-workspace";

export default function ActivityRoute() {
  useLegacyView(() => activityWorkspace());
  return null;
}
