import { useLegacyView } from "../../app/useLegacyView";
import { landing } from "../../public-landing";

export default function LandingRoute() {
  useLegacyView(() => landing(), "/");
  return null;
}
