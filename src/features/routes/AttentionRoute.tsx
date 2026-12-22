import { useLegacyView } from "../../app/useLegacyView";
import { attentionWorkspace } from "../../attention-workspace";

export default function AttentionRoute() {
  useLegacyView(() => attentionWorkspace());
  return null;
}
