/**
 * What a guest link to a resource shows (docs/agents/resources.md "Share"), with no zod: the host draws it, the Work
 * service hands it to the guest's page as it was sent, and the page shows it read-only. A page is the kit's own
 * markup, drawn again from its parts and sealed (no script, no frame, nothing remote, pictures as data); a picture
 * set is its pictures with their labels and captions, never its notes or who made what.
 */
export type GuestResourceView =
  | { kind: 'page'; title: string; html: string }
  | { kind: 'pictures'; title: string; pictures: GuestPicture[] }

export interface GuestPicture {
  label?: string
  caption?: string
  /** a `data:image/…;base64,` URL */
  src: string
  w?: number
  h?: number
}

/** The pictures a link may carry at most, in bytes: a set or page past this is refused at Share. */
export const GUEST_RESOURCE_BYTES = 16 * 1024 * 1024
