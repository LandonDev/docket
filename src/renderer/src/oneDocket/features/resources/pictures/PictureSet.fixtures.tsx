// Static renders of a picture set (bun scripts/ui-preview.ts src/renderer/src/oneDocket/features/resources/pictures/PictureSet.tsx#PictureSetBody --shot).
// Every picture here is drawn from nothing: a made-up sign-in screen.
const screen = (title: string, accent: string, rows: number, w = 640, h = 420): string => {
  const fields = Array.from({ length: rows }, (_, i) => `<rect x="200" y="${150 + i * 56}" width="240" height="36" rx="6" fill="#fff" stroke="#d4d4d8"/>`).join("")
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 640 420"><rect width="640" height="420" fill="#f4f4f5"/><rect x="160" y="60" width="320" height="${130 + rows * 56}" rx="12" fill="#fafafa" stroke="#e4e4e7"/><text x="200" y="118" font-family="Helvetica" font-size="20" font-weight="600" fill="#18181b">${title}</text>${fields}<rect x="200" y="${150 + rows * 56}" width="240" height="36" rx="6" fill="${accent}"/></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}
const at = Date.UTC(2026, 11, 19, 17, 5)
const pictures = [
  { id: "a", src: screen("Sign in", "#71717a", 3), label: "Before", caption: "Three fields and a grey button.", by: "you", at, w: 640, h: 420 },
  { id: "b", src: screen("Sign in", "#2563eb", 2), label: "After", caption: "Email and password only; the button takes the brand blue.", by: "t1", at, w: 640, h: 420 },
  { id: "c", src: screen("Check your mail", "#2563eb", 1, 640, 320), label: "Sent", by: "t1", at, w: 640, h: 320 },
]
const notes = [
  { id: "n1", picture: "a", x: 0.5, y: 0.43, text: "Who needs a username here?", by: "you", at, rev: 1, answers: [{ text: "Dropped it; email is the name.", by: "t1", at: at + 60_000 }] },
  { id: "n2", picture: "a", x: 0.5, y: 0.83, text: "The button reads as disabled.", by: "you", at: at + 120_000, rev: 2, answers: [], done: true },
  { id: "n3", picture: "b", x: 0.5, y: 0.63, text: "Show the password rules under the field.", by: "you", at: at + 180_000, rev: 3, answers: [] },
]
const view = { id: "set", title: "Sign-in", rev: 4, private: false, editable: true, pictures, notes, names: { t1: "Rework sign-in" } }
const edit = async (): Promise<boolean> => true

const pointAt = async (): Promise<void> => {
  const spot = document.querySelector<HTMLButtonElement>('button[aria-label^="Point at a spot"]')
  if (!spot) throw new Error("Missing preview control: picture")
  // The page renders before layout: give the press a box to measure.
  const box = { left: 0, top: 0, width: 640, height: 420 }
  spot.getBoundingClientRect = () => box as DOMRect
  spot.dispatchEvent(new window.MouseEvent("click", { bubbles: true, clientX: box.left + box.width * 0.72, clientY: box.top + box.height * 0.3 }))
  await new Promise((r) => setTimeout(r, 50))
}

const openReply = async (): Promise<void> => {
  const reply = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Reply")
  if (!reply) throw new Error("Missing preview control: Reply")
  reply.click()
  await new Promise((r) => setTimeout(r, 50))
}

// The second picture's bytes never come: its place says so.
const failSecond = async (): Promise<void> => {
  const picture = document.querySelector<HTMLImageElement>('[data-picture="b"] img')
  if (!picture) throw new Error("Missing preview picture: After")
  picture.dispatchEvent(new window.Event("error"))
  await new Promise((r) => setTimeout(r, 50))
}

export default [
  { name: "One at a time, with its notes", props: { view: { ...view, layout: "one" }, edit } },
  { name: "A spot chosen for a new note", props: { view: { ...view, layout: "one" }, edit }, prepare: pointAt },
  { name: "A note with a reply open", props: { view: { ...view, layout: "one" }, edit }, prepare: openReply },
  { name: "Side by side", props: { view: { ...view, layout: "pair" }, edit } },
  { name: "Side by side, a picture that did not load", props: { view: { ...view, layout: "pair" }, edit }, prepare: failSecond },
  { name: "All in a row", props: { view: { ...view, layout: "walk" }, edit } },
  { name: "Read-only: a set that cannot be written here", props: { view: { ...view, layout: "one", editable: false }, edit } },
  { name: "Empty", props: { view: { ...view, layout: "one", pictures: [], notes: [] }, edit } },
]

/** The made-up set, for the window's own pictures (PictureSet.preview.fixtures.tsx). */
export const FIXTURE_SET = { ...view, layout: "one" }
