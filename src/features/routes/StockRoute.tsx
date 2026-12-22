import { useLegacyView } from "../../app/useLegacyView";
import { stockWorkspace } from "../../stock-workspace";

export default function StockRoute() {
  useLegacyView(() => stockWorkspace());
  return null;
}
