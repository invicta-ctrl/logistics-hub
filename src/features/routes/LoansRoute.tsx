import { useLegacyView } from "../../app/useLegacyView";
import { loansWorkspace } from "../../loans-workspace";

export default function LoansRoute() {
  useLegacyView(() => loansWorkspace());
  return null;
}
