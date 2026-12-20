import type { Entry } from "../../ports";
import { ResourcesPage } from "./ResourcesPage";

export default { version: 1, id: "resources", slots: { resources: ResourcesPage } } satisfies Entry;
