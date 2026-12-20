import type { Entry } from "../../ports";
import { Asks } from "./Asks";

export default { version: 1, id: "asks", slots: { asks: Asks } } satisfies Entry;
