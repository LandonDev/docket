/**
 * A batch step's name as he reads it, on the board, the Masters page and the menu bar alike. The step every batch
 * starts with is stored as "Gate", a word that says nothing to him: it is "Tests". A step he named keeps his name.
 * The stored name stays on the wire and in what the master is told (Run again names the step it runs).
 */
export const stepWord = (name: string): string => (name.trim() === 'Gate' ? 'Tests' : name)
