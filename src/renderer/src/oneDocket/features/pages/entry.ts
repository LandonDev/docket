import type { Entry } from "../../ports";
import { Pages } from "./Pages";
import { Favorites } from "./favorites";

export default { version: 1, id: "pages", slots: { pages: Pages, favorites: Favorites } } satisfies Entry;
