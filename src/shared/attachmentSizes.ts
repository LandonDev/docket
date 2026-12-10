// An upload's sizes: plain values with no zod, so the window's first paint reads them without the wire shapes
// (contract-attachments.ts re-exports them).

/** Raw bytes per `attachment.chunk` / `attachment.readRange` frame. */
export const ATTACHMENT_CHUNK_BYTES = 2 * 1024 * 1024
/** `attachment.maxBytes` when the host has no setting: 200 MB per file. */
export const DEFAULT_ATTACHMENT_MAX_BYTES = 200 * 1024 * 1024
