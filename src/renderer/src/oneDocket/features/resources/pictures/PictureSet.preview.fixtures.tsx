// The set's window (bun scripts/ui-preview.ts src/renderer/src/oneDocket/features/resources/pictures/PictureSet.preview.tsx#SetOpened --shot).
import { FIXTURE_SET } from "./PictureSet.fixtures"

export default [
  { name: "The set in its dialog", props: { title: "Sign-in", view: FIXTURE_SET, gone: null } },
  { name: "Loading: bones from the sample set", props: { title: "Sign-in", view: null, gone: null } },
  { name: "Cannot open", props: { title: "Sign-in", view: null, gone: "This set cannot be opened." } },
]
