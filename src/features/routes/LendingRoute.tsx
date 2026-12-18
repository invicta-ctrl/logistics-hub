import * as React from "react";
import { consumeInitialPainted } from "../../app/initialPainted";
import { useLegacyView } from "../../app/useLegacyView";
import { lending } from "../../public";

export default function LendingRoute() {
  const skipInitial = React.useMemo(() => consumeInitialPainted("/lending"), []);
  useLegacyView(() => lending(), skipInitial);
  return null;
}
