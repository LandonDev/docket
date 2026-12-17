import type { Entry } from "../../ports";
import { Notices } from "./Notices";
import { SideFoot } from "./SideFoot";
import "./doors.css";

export default { version: 1, id: "doors", slots: { notices: Notices, sideFoot: SideFoot } } satisfies Entry;
