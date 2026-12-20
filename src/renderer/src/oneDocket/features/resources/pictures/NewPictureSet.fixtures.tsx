// The New picture set dialog (bun scripts/ui-preview.ts src/renderer/src/oneDocket/features/resources/pictures/NewPictureSet.tsx#NewPictureSet --shot).
const open = async (): Promise<void> => {
  const button = document.querySelector<HTMLButtonElement>('button[aria-label="New picture set"]')
  if (!button) throw new Error("Missing preview control: New picture set")
  button.click()
  await new Promise((r) => setTimeout(r, 50))
}

export default [{ name: "Open", props: { asks: [{ environmentId: "local", scope: { master: "m1" } }], refresh: () => {} }, prepare: open }]
