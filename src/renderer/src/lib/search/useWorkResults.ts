import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { SEARCH_TEXT_MAX } from "@shared/work/search";
import type { ParsedQuery } from "../crossHostSearch";
import type { WorkspaceMeta } from "../tcserver/types";
import { SearchController, liveDeps } from "../../work/search/controller";
import { askHost, searchHosts } from "../../work/search/hosts";
import { savedOfState, useLiveDown } from "../../work/shell/lifeosLive";
import { downWords } from "../../work/shell/lifeosDown";
import { connectingWords } from "../../work/shell/lifeosWords";
import { asksNetwork, busy, rowsOf, withLifeosLine } from "../../work/search/model";
import type { WorkResult } from "./scope";

// `made`: what threads made (Resources), a kind of file as Files keeps it.
const kinds = ["task", "mail", "project", "file", "doc", "made"];
export function workKinds({ project, types }: ParsedQuery) {
  if (project) return [];
  return kinds.filter((k) => !types || types.some((type) => type === k || (type === "file" && (k === "doc" || k === "made"))));
}

// A controller per scope keeps even the first render of a new query free
// of the previous job's matches. Let Work own the instant/network split.
export function useWorkResults(parsed: ParsedQuery, access: string, scope: string, workspaces: WorkspaceMeta[], attempt: number) {
  const [retry, refresh] = useState(0);
  const { text } = parsed;
  const requested = workKinds(parsed).join(",");
  const controller = useMemo(() => {
    if (!access || !requested || !text || text.length > SEARCH_TEXT_MAX) return null;
    const allowed = new Set(access.split("\n"));
    const { hosts } = searchHosts(null, { on: () => allowed });
    if (!hosts.length) return null;
    const wanted = requested.split(",");
    const search = new SearchController(
      liveDeps(async (id, params) => {
        const answer = await askHost(id, params);
        return {
          ...answer,
          pending: answer.pending.filter((source) => wanted.includes(source.kind)),
          groups: answer.groups.filter((group) => wanted.includes(group.kind)),
        };
      }),
    );
    return { search, hosts, kind: wanted.length === 1 ? wanted[0] : null };
  }, [text, requested, access, scope, attempt, workspaces, retry]);
  useEffect(() => {
    if (!controller) return;
    const { search, hosts, kind } = controller;
    const timer = window.setTimeout(() => search.search(text, kind, hosts), 200);
    return () => {
      window.clearTimeout(timer);
      search.close();
    };
  }, [controller, text]);
  const asked = useSyncExternalStore(controller?.search.subscribe ?? noop, controller?.search.read ?? empty, empty);
  const left = asked?.quiet.find((q) => q.lifeos)?.lifeos;
  const home = asked?.hosts.find((h) => h.home);
  const live = useLiveDown(left ? savedOfState(left.state) : null, home?.id, () => refresh((n) => n + 1));
  const line = !home ? null : live.down ? downWords(live.down, home.name) : live.waits ? connectingWords(home.name) : null;
  const model = asked && home ? withLifeosLine(asked, line) : asked;
  const hits: WorkResult[] = [];
  if (model)
    for (const row of rowsOf(model)) {
      if (row.type !== "hit" || row.held || row.hit.open.to === "thread") continue;
      const { hit, host } = row;
      const workspace = workspaces.find((w) => w.kind === "work" && w.environmentId === host && w.id === hit.workspaceId);
      if (workspace) hits.push({ kind: "work", id: JSON.stringify(["work", host, workspace.id, hit.key]), host, hit, workspace });
    }
  const workOnly = !!scope && parsed.types?.every((type) => type === "mail" || type === "task");
  let issue = model?.quiet[0]?.line ?? null;
  if (!issue && workOnly && text) {
    if (text.length > SEARCH_TEXT_MAX) issue = `Use up to ${SEARCH_TEXT_MAX} characters to search Work.`;
    else if (parsed.project) issue = "Remove the project filter to search Work.";
    else if (!controller) issue = "Work search is unavailable on the selected computers.";
    else if (!asksNetwork(text)) issue = "Type at least two characters to search all of Work.";
  }
  return { hits, searching: !!model && (!model.gen || busy(model)), issue };
}
const noop = () => () => {};
const empty = () => null;
