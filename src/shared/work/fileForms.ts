/**
 * The forms a new file may take on disk (docs/agents/work-files.md "New"): its extension, lower case, no dot.
 * A place decides the form (the workspace's folder keeps a document as `.tcdoc`, a Teams library as `.docx`);
 * a maker (work/files/hooks.ts `registerFileMaker`) says which of them it writes and its editor then edits in
 * place. Google's and LifeOS's own types are made by their places, not written as files, so they are not forms.
 */
export const FILE_FORMS = ['tcdoc', 'tcsheet', 'docx', 'xlsx', 'pptx', 'md', 'txt'] as const
export type FileForm = (typeof FILE_FORMS)[number]
export const isFileForm = (value: string): value is FileForm => (FILE_FORMS as readonly string[]).includes(value)

/**
 * Docket's own forms, and the kind each is: what New makes in the workspace's folder, and what he may pick in a
 * Teams or OneDrive library on a computer's own disk in place of the Word or Excel file a plain New makes there.
 */
export const OWN_FORMS = ['tcdoc', 'tcsheet'] as const
export type OwnForm = (typeof OWN_FORMS)[number]
export const OWN_FORM_KIND = { tcdoc: 'document', tcsheet: 'sheet' } as const satisfies Record<OwnForm, string>
export const isOwnForm = (value: string): value is OwnForm => (OWN_FORMS as readonly string[]).includes(value)
