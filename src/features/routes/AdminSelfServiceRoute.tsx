import { useLegacyView } from "../../app/useLegacyView";
import { selfServiceSettings } from "../../admin-self-service";

export default function AdminSelfServiceRoute() {
  useLegacyView(() => selfServiceSettings());
  return null;
}
