import { useLegacyView } from "../../app/useLegacyView";
import { selfService } from "../../self-service-app";

export default function SelfServiceRoute() {
  useLegacyView(() => selfService());
  return null;
}
