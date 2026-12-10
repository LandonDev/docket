/**
 * A host's name as it reads mid-line (docs/DESIGN.md, one name a thing): "The box" is "the box" and "This Mac" is "this
 * Mac" (the registry's words for this machine, "This PC" and a browser's "This host" alike), a host's name and not a
 * proper noun; "MacBook" and "The Purdue Office" stay. The one wording of a computer's state is src/shared/hostState.ts.
 */
export { nameInLine } from "@shared/hostState";
