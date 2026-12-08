// Fixtures for `bun run ui:preview src/renderer/src/surfaces/transcript/CodeAskDialog.fixtures.tsx`: a code card's
// Enter code… (ApprovalCard.tsx), with the window the thread asked from, and with none.
import type { Link } from "../../lib/connection";
import type { ShotMedia } from "./ComputerShotRow";

const window = new URL("../../../../main/server/computer/fixtures/apps/chrome/form/window.jpg", import.meta.url).href;
const picture = { path: "/w/.temp-code/attachments/s1/computer/0004.jpg", width: 930, height: 1280 };
const link = { request: async () => ({ taken: true }) } as unknown as Link;
const base = { link, host: "local", sessionId: "s1", requestId: "a-1", onGiven: () => undefined, onClose: () => undefined };
const ready: ShotMedia = { status: "ready", url: window };

export default [
  { name: "the window and the field", props: { ...base, ask: { app: "Google Chrome", site: "Cloudflare", field: 'text field "Code"', picture }, media: ready } },
  { name: "no picture, a field with no name", props: { ...base, ask: { app: "Microsoft Edge", site: "Sign in to your account", field: "text field" } } },
];
