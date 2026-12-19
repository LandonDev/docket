import type { Entry } from "../../ports";
import { StatusLine } from "./StatusLine";
import "./footer.css";

export default {
  version: 1,
  id: "footer",
  slots: { footer: StatusLine },
} satisfies Entry;
