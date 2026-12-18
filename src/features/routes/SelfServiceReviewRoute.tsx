import { useLegacyView } from "../../app/useLegacyView";
import { selfServiceReview } from "../../self-service-review";

export default function SelfServiceReviewRoute() {
  useLegacyView(() => selfServiceReview());
  return null;
}
