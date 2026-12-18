import { useLegacyView } from "../../app/useLegacyView";
import { catalogueWorkspace } from "../../catalogue-workspace";

export default function CatalogueRoute() {
  useLegacyView(() => catalogueWorkspace());
  return null;
}
