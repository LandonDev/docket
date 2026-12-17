import type { Entry } from "../../ports";
import { Sidebar } from "./Sidebar";

export default { version: 1, id: "sidebar", slots: { sidebar: Sidebar } } satisfies Entry;
