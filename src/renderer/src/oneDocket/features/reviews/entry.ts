import type { Entry } from "../../ports";
import { ReviewsPage } from "./ReviewsPage";

export default { version: 1, id: "reviews", slots: { reviewsPage: ReviewsPage } } satisfies Entry;
