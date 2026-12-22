import { useLegacyView } from "../../app/useLegacyView";
import { lending } from "../../public";

export default function LendingRoute() {
  useLegacyView(() => lending(), "/lending");
  return null;
}
