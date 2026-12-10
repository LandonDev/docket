/** The Mac's URL for a forward. No zod, so the window's first paint reads it (contract-ports.ts re-exports it). */
export const macUrl = (macPort: number): string => `http://localhost:${macPort}`
