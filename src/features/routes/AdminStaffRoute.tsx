import { useLegacyView } from "../../app/useLegacyView";
import { staffAccounts } from "../../admin";

export default function AdminStaffRoute() {
  useLegacyView(() => staffAccounts());
  return null;
}
