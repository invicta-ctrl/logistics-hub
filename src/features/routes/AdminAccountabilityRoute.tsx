import { useLegacyView } from "../../app/useLegacyView";
import { accountability } from "../../admin-accountability";

export default function AdminAccountabilityRoute() {
  useLegacyView(() => accountability());
  return null;
}
