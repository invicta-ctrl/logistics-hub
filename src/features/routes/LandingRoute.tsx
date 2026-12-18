import { useLegacyView } from "../../app/useLegacyView";
import { landing } from "../../public";

export default function LandingRoute() {
  useLegacyView(() => landing());
  return null;
}
