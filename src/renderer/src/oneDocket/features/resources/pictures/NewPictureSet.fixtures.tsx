// The New picture set dialog (bun scripts/ui-preview.ts src/renderer/src/oneDocket/features/resources/pictures/NewPictureSet.tsx#NewPictureSet --shot).
const open = async (): Promise<void> => {
  const button = document.querySelector<HTMLButtonElement>('button[aria-label="New picture set"]')
  if (!button) throw new Error("Missing preview control: New picture set")
  button.click()
  await new Promise((r) => setTimeout(r, 50))
}

// Two pictures chosen from his computer, as the hidden file field hands them over.
const choose = async (): Promise<void> => {
  await open()
  const field = document.querySelector<HTMLInputElement>('input[type="file"]')
  const name = document.querySelector<HTMLInputElement>('input[aria-label="Name"]')
  if (!field || !name) throw new Error("Missing preview control: the dialog's fields")
  const files = ["sign-in-before.png", "sign-in-after.png"].map((file) => new window.File([new Uint8Array([1])], file, { type: "image/png" }))
  Object.defineProperty(field, "files", { configurable: true, value: files })
  field.dispatchEvent(new window.Event("change", { bubbles: true }))
  await new Promise((r) => setTimeout(r, 50))
}

const props = { asks: [{ environmentId: "local", scope: { master: "m1" } }], refresh: () => {} }
export default [
  { name: "Open", props, prepare: open },
  { name: "Pictures chosen", props, prepare: choose },
]
