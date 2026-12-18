import { useLegacyView } from "../../app/useLegacyView";
import { systemStatus } from "../../admin-system";

export default function AdminSystemRoute() {
  useLegacyView(() => systemStatus());
  return null;
}
