import { useLegacyView } from "../../app/useLegacyView";
import { myAccount } from "../../admin";

export default function AccountRoute() {
  useLegacyView(() => myAccount());
  return null;
}
