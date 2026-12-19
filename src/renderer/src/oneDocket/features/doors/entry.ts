import type { Entry } from "../../ports";
import { Notices } from "./Notices";
import "./doors.css";

export default { version: 1, id: "doors", slots: { notices: Notices } } satisfies Entry;
