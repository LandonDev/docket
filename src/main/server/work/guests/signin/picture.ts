import { PICTURE_MAX_BYTES, PICTURE_TYPES } from '../store'

/**
 * The picture a guest's own sign-in gave, fetched once by main (docs/agents/work-guests.md "Whose face"), under the
 * rules Mail's `faceOf` fetches his own by: an address the provider's own host serves over https, no redirect
 * followed, an image a page may draw (never SVG or a page), 2 MiB at most. Anything else is no picture: the person
 * shows initials, and nothing is said.
 */
export async function fetchPicture(address: string, o: { allowed(url: URL): boolean; fetch?: typeof fetch; ms?: number }): Promise<{ bytes: Uint8Array; type: string } | null> {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return null
  }
  if (!o.allowed(url)) return null
  const fetchFn = o.fetch ?? ((input, init) => fetch(input, init))
  try {
    const res = await fetchFn(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(o.ms ?? 5_000), headers: { Accept: 'image/jpeg, image/png, image/webp, image/gif' } })
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
    if (!res.ok || !PICTURE_TYPES.has(type)) return null
    if (Number(res.headers.get('content-length') ?? 0) > PICTURE_MAX_BYTES) return null
    // Read under the cap, whatever length it claimed: a body that runs past it is dropped, not kept in part.
    const reader = res.body?.getReader()
    if (!reader) return null
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > PICTURE_MAX_BYTES) {
        await reader.cancel().catch(() => {})
        return null
      }
      chunks.push(value)
    }
    return size > 0 ? { bytes: Buffer.concat(chunks), type } : null
  } catch {
    return null
  }
}
