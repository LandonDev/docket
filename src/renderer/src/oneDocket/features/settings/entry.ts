import type { Entry } from "../../ports";
import { SettingsSlot } from "./SettingsSlot";

export default { version: 1, id: "settings", slots: { settings: SettingsSlot } } satisfies Entry;
