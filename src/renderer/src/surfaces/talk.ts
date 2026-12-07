// The parts of talking to a thread that wait for a need: one chunk (chunks.ts `talkChunk`).
export { SteerWords } from "./transcript/SteerWords";
export { AlsoLine, AlsoSendMenu } from "../chrome/AlsoSend";
export { alsoSend, alsoSendTold, alsoSentWords } from "../lib/alsoSend";
export { SendToThread } from "../chrome/SendToThread";
export { ForwardedQuote } from "./transcript/ForwardedQuote";
export { forwardedPlain, parseForward } from "@shared/forward";
