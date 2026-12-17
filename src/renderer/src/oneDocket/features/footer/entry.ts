import type { Entry } from "../../ports";
import { ChatPicker } from "./ChatPicker";
import { ScopeMenu } from "./ScopeMenu";
import "./footer.css";

export default {
  version: 1,
  id: "footer",
  slots: { footer: ScopeMenu, chatPicker: ChatPicker },
} satisfies Entry;
