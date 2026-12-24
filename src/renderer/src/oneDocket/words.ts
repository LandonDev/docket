import type { LayoutWords } from "../lib/layoutWords";

/** One Docket's words for a place (docs/agents/one-docket.md "Words"): no kind of thread, no kind of workspace. */
export const ONE_WORDS: LayoutWords = {
  // The host's `CROSS_JOB_CHATS`, spelled here to keep its schemas out of the first paint (words.test.ts holds the two equal).
  chats: "Chats across jobs",
  chatsInLine: "chats across jobs",
  aWorkspace: "A workspace",
  todayEmpty: "Add a workspace to see its day here.",
  managedLine: "Serves one job",
  setupLine: "Link it to the box and hand it your accounts, LifeOS and jobs' folders. You pick before the link is made.",
  layoutLine: "Show your workspaces across the top of the window.",
  repos: "Repos",
  linkedRepos: "Linked repos",
  linkRepo: "Link a repo",
  noRepos: "No repos",
  everyRepoLinked: "Every repo is linked",
  noRepoToStartIn: "No projects",
  repoThreadItem: "Start a thread in a project…",
  repoThread: "Start a thread in a project",
  search: "Search jobs",
  searchScope: "In job search",
  searchResults: "Job search results",
  searchTooLong: (max) => `Use up to ${max} characters to search jobs.`,
  searchFiltered: "Remove the project filter to search jobs.",
  searchAway: "Job search is unavailable on the selected computers.",
  searchShort: "Type at least two characters to search all jobs.",
  mentionsFailed: "Couldn't search jobs",
  oneSet: true,
  repoIsProject: true,
};
