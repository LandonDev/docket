import type { Entry } from "../../ports";
import { SearchButton } from "./SearchButton";

export default { version: 1, id: "search", slots: { search: SearchButton } } satisfies Entry;
