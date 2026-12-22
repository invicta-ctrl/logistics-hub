import { useLegacyView } from "../../app/useLegacyView";
import { printingPage } from "../../print-app";

export default function PrintRoute() {
  useLegacyView(() => printingPage(), "/print");
  return null;
}
