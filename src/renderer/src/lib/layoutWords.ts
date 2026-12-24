/**
 * The words shared parts say for a place, where the two layouts say them differently (docs/agents/one-docket.md
 * "Words"). Classic's stand unless a layout brings its own as its root loads (`setLayoutWords`, oneDocket/words.ts):
 * one set for the window's life, so a plain read is enough. Classic brings none and this file asks it nothing.
 *
 * One Docket's name no kind of thread: a thread is a thread, in a workspace (lib/kindWordsGuard.test.ts).
 */
export type LayoutWords = {
  /** The chats outside every workspace that read every job's data. */
  chats: string;
  chatsInLine: string;
  /** A workspace whose name this window does not know. */
  aWorkspace: string;
  todayEmpty: string;
  managedLine: string;
  setupLine: string;
  layoutLine: string;
  /** Settings' group of repos and folders, and a job's list of the ones linked to it. */
  repos: string;
  linkedRepos: string;
  linkRepo: string;
  noRepos: string;
  everyRepoLinked: string;
  noRepoToStartIn: string;
  /** A task's start in a repo: its row and its dialog. */
  repoThreadItem: string;
  repoThread: string;
  /** The search of jobs' mail, tasks, people and files. */
  search: string;
  searchScope: string;
  searchResults: string;
  searchTooLong: (max: number) => string;
  searchFiltered: string;
  searchAway: string;
  searchShort: string;
  mentionsFailed: string;
  /** The message box and the type and access pickers say one set of words in every thread. */
  oneSet: boolean;
  /** A repo is one project: the rows the host keeps under it go by the repo's name, and none is made (docs/agents/one-docket.md "A repo is one project"). */
  repoIsProject: boolean;
};

export const CLASSIC_WORDS: LayoutWords = {
  chats: "Work Chats",
  chatsInLine: "Work Chats",
  aWorkspace: "A Work workspace",
  todayEmpty: "Add a Work workspace to see its day here.",
  managedLine: "Serves one Work job",
  setupLine: "Link it to the box and hand it your accounts, LifeOS and Work folders. You pick before the link is made.",
  layoutLine: "Show Work and Code workspaces across the top of the window.",
  repos: "Code workspaces",
  linkedRepos: "Linked code workspaces",
  linkRepo: "Link a code workspace",
  noRepos: "No code workspaces",
  everyRepoLinked: "Every code workspace is linked",
  noRepoToStartIn: "No code workspace on a host with Work on",
  repoThreadItem: "Open a code thread…",
  repoThread: "Open a code thread",
  search: "Search Work",
  searchScope: "In Work search",
  searchResults: "Work search results",
  searchTooLong: (max) => `Use up to ${max} characters to search Work.`,
  searchFiltered: "Remove the project filter to search Work.",
  searchAway: "Work search is unavailable on the selected computers.",
  searchShort: "Type at least two characters to search all of Work.",
  mentionsFailed: "Couldn't search Work",
  oneSet: false,
  repoIsProject: false,
};

let words = CLASSIC_WORDS;
export const layoutWords = (): LayoutWords => words;

/** A layout's root brings its words before anything draws. Answers the way back, for a test. */
export function setLayoutWords(next: LayoutWords): () => void {
  const before = words;
  words = next;
  return () => {
    words = before;
  };
}
