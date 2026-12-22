import { useLegacyView } from "../../app/useLegacyView";
import { staffLogin } from "../../staff-shell";

export default function StaffLoginRoute() {
  useLegacyView(() => staffLogin());
  return null;
}
