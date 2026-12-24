/**
 * What a click on a file link does with the thing it names (docs/agents/several-computers.md "A link in a thread opens
 * where he sits"). One rule for the window (which way to go) and for the main process (what the system may open).
 */

/**
 * The only files a click hands to the system's own app: documents, pictures, sound and film, pages and archives. Every
 * other kind is shown in its folder. The list says what opens, never what does not: a system keeps adding kinds that
 * run (`.command`, `.terminal`, `.workflow`, `.inetloc`, `.lnk`, `.msc`, `.desktop`), and one not known here must never run.
 */
export const OPENS: ReadonlySet<string> = new Set(
  (
    'pdf doc docx dotx rtf odt pages xls xlsx xltx csv tsv ods numbers ppt pptx potx odp key epub ' +
    'txt text md markdown log json xml yaml yml srt vtt ' +
    'png jpg jpeg gif webp bmp ico heic heif avif tif tiff svg psd ai eps indd sketch fig xd ' +
    'mp3 m4a aac wav aif aiff ogg oga flac mp4 m4v mov webm mkv avi ' +
    'html htm eml ics vcf zip ttf otf woff woff2'
  ).split(' '),
)

/** Pictures, film and sound Docket's viewer draws (server/media.ts). */
const MEDIA: ReadonlySet<string> = new Set('png jpg jpeg gif webp svg bmp ico avif heic heif mp4 m4v mov webm mkv ogv mp3 m4a aac wav ogg oga flac'.split(' '))
export const isMedia = (path: string): boolean => MEDIA.has(extOf(path))

/** Text Docket's editor shows. A name in neither list is read first. */
const SHOWS: ReadonlySet<string> = new Set(
  (
    'txt text md markdown mdx log json jsonc json5 jsonl ndjson xml yaml yml toml ini conf cfg env lock diff patch srt vtt tex ' +
    'ts tsx mts cts js jsx mjs cjs css scss sass less vue svelte astro py pyi rb rs go java kt kts scala swift m mm c h cc cpp cxx hpp cs fs php lua r jl ' +
    'dart ex exs erl clj hs ml pl sql graphql gql proto sh bash zsh fish ps1 bat cmd gradle groovy cmake make mk dockerfile tf hcl nix'
  ).split(' '),
)
const SHOWN_NAMES = /^(dockerfile|makefile|gemfile|rakefile|procfile|license|licence|readme|changelog|notice|authors|codeowners|\.[a-z]+(rc|ignore|attributes))$/i

/** Kinds that are made to be started: pointed at in their folder, though many read as text. Source he reads as code (`.sh`, `.py`) is shown as code. */
const STARTS: ReadonlySet<string> = new Set('app command tool terminal workflow action scpt applescript shortcut webloc inetloc fileloc url desktop lnk exe com scr msi reg vbs wsf hta msc jar jnlp appimage deb rpm run pkg dmg mobileconfig'.split(' '))

export const extOf = (path: string): string => /\.([^./\\]+)$/.exec(nameOf(path).replace(/^\.+/, ''))?.[1]?.toLowerCase() ?? ''
export const nameOf = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path

/** Whether the system's own app may open the file on a click. */
export const systemOpens = (path: string): boolean => OPENS.has(extOf(path))

/**
 * Whether a folder's click opens it, or only points at it: a folder with an ending can be an app or another package the
 * system would start (`Docket.app`, `Build.workflow`), so it is pointed at.
 */
export const folderOpens = (path: string): boolean => extOf(path) === ''

/**
 * Where a file's click leads. `view`: Docket's own editor or viewer, from where the file lies. `app`: this computer, whose
 * main process opens it or points at it (`systemOpens`). `ask`: the name says neither, so the first bytes do.
 */
export function wayOf(path: string, at: { line?: number; inProject?: boolean } = {}): 'view' | 'app' | 'ask' {
  const ext = extOf(path)
  if (at.line || SHOWN_NAMES.test(nameOf(path)) || SHOWS.has(ext) || MEDIA.has(ext)) return 'view'
  // A page is read as code in a project and looked at anywhere else.
  if (ext === 'html' || ext === 'htm') return at.inProject ? 'view' : 'app'
  return OPENS.has(ext) || STARTS.has(ext) ? 'app' : 'ask'
}

/** Whether the first bytes of a file read as text: no zero byte. */
export const readsAsText = (head: Uint8Array): boolean => !head.includes(0)

/** A file past this is copied only once he said so. */
export const ASK_PAST_BYTES = 2 * 1024 ** 3
/** A folder past either is not copied: it is shown where it lies. */
export const FOLDER_MOST = { files: 5000, bytes: 2 * 1024 ** 3 } as const

/** A computer's name as a link's address says it: "Landon’s Mac mini" is `landons-mac-mini` (`file://landons-mac-mini/Users/…`). */
export const computerSlug = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’‘]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
