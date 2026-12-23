import { useLegacyView } from "../../app/useLegacyView";
import { offlinePage } from "../../public";

export default function OfflineRoute() {
  useLegacyView(() => offlinePage(), undefined, false);
  return null;
}
