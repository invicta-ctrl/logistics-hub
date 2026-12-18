import { useLegacyView } from "../../app/useLegacyView";
import { locationsWorkspace } from "../../locations-workspace";

export default function LocationsRoute() {
  useLegacyView(() => locationsWorkspace());
  return null;
}
