import { useLegacyView } from "../../app/useLegacyView";
import { notFound } from "../../public";

export default function NotFoundRoute() {
  useLegacyView(() => notFound());
  return null;
}
