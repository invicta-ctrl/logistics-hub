import { useLegacyView } from "../../app/useLegacyView";
import { staffDirectory } from "../../directory-workspace";

export default function AdminDirectoryRoute() {
  useLegacyView(() => staffDirectory());
  return null;
}
