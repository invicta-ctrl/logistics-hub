import { useLegacyView } from "../../app/useLegacyView";
import { operationsWorkspace } from "../../operations-workspace";

export default function OperationsRoute() {
  useLegacyView(() => operationsWorkspace());
  return null;
}
