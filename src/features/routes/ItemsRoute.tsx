import { useLegacyView } from "../../app/useLegacyView";
import { workspace } from "../../staff";

export default function ItemsRoute() {
  useLegacyView(() => workspace());
  return null;
}
