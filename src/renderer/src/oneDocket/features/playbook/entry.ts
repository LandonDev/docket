import type { Entry } from "../../ports";
import { YourWays } from "./YourWays";

export default { version: 1, id: "playbook", slots: { yourWays: YourWays } } satisfies Entry;
