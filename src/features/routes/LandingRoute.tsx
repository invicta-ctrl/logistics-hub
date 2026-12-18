import * as React from "react";
import { consumeInitialPainted } from "../../app/initialPainted";
import { useLegacyView } from "../../app/useLegacyView";
import { landing } from "../../public";

export default function LandingRoute() {
  const skipInitial = React.useMemo(() => consumeInitialPainted("/"), []);
  useLegacyView(() => landing(), skipInitial);
  return null;
}
