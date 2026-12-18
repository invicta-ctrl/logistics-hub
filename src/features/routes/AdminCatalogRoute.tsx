import { useLegacyView } from "../../app/useLegacyView";
import { catalogSettings } from "../../admin-catalog";

export default function AdminCatalogRoute() {
  useLegacyView(() => catalogSettings());
  return null;
}
