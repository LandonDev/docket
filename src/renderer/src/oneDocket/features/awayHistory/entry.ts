import type { Entry } from "../../ports";
import { AwayHistory } from "./AwayHistory";

export default { version: 1, id: "awayHistory", slots: { awayHistory: AwayHistory } } satisfies Entry;
