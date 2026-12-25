/** An HTML file's live page, between the window and main (src/main/htmlPage.ts). */

/** Where a view of the page stands: the editor's pane, a Files tab, Quick Look. */
export type HtmlPagePlace = 'editor' | 'files' | 'look'

export interface HtmlPageAsk {
  /** the computer the file lies on, and what it answered (`fs.page`, `work.files.page`) */
  host: string
  token: string
  path: string
  web: boolean
  /** which file it is, in the window's own words: the same file keeps what its page stored */
  file: string
  place: HtmlPagePlace
}
export type HtmlPageAnswer = { ok: true; id: string; src: string; partition: string } | { ok: false }

/** What a page did that is the window's to act on: a key of the app's, or a link out of a page with no web. */
export type HtmlPageEvent =
  | { is: 'key'; key: { key: string; code: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean } }
  | { is: 'link'; url: string }
  /** a part of one of its files, from the computer it lies on: answered with `part` */
  | { is: 'read'; read: number; at: string; offset: number; length: number }
  /** the page's own file did not come */
  | { is: 'lost' }

const NAME = /\.(?:html?|xhtml)$/i
export const isHtmlName = (path: string): boolean => NAME.test(path)
