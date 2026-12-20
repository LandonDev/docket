import type { Fact } from "@shared/playbook/facts";
import type { LineReach, PlaybookPage } from "@shared/playbook/page";
import type { SuggestionDecisionResult, SuggestionsResult } from "@shared/playbook/suggestions";
import { hostRequest } from "../../../surfaces/settings/parts/hostRpc";

/**
 * What the page asks about past work in a workspace, and the one place it asks: the counted facts (`playbook.facts`
 * by workspace key) and the lines the app offers, with his press on one (`playbook.suggestions.list`, `.accept`,
 * `.dismiss`; docs/agents/master-playbook.md "Suggestions from past work"). The host counts, words and decides; the
 * page shows a preview and names it by id in a press, never a line of its own.
 */

/** A line the app offers for one part: the line it would add, the count that earned it, who would read it. */
export type Offered = { id: string; text: string; why: string; reach: LineReach; workspaceId: string };
export type LearnedHere = { facts: Fact[]; offered: Offered[] };

export type LearnedPort = {
  read: () => Promise<LearnedHere>;
  /** His press: `add` answers the line's part as the computer now holds it; `dismiss` answers null. */
  decide: (offered: Offered, decision: "add" | "dismiss") => Promise<PlaybookPage | null>;
};

/**
 * The port for one workspace on the computer that holds his playbook. `workspaceIds` are the workspace's rows there,
 * each a part of the page: a line is offered for one of them and added to that one alone. `offers` false (a window
 * that may not press) reads the facts and asks for no offer, which is his own to see.
 */
export function learnedPort(environmentId: string, workspaceKey: string, workspaceIds: readonly string[], offers: boolean): LearnedPort {
  return {
    read: async () => {
      const [{ facts }, ...lists] = await Promise.all([
        hostRequest<{ facts: Fact[] }>(environmentId, "playbook.facts", { workspaceKey }),
        ...(offers ? workspaceIds.map((workspaceId) => hostRequest<SuggestionsResult>(environmentId, "playbook.suggestions.list", { workspaceId })) : []),
      ]);
      const offered = lists.flatMap((list, i) => list.suggestions.map(({ id, text, reach, evidence }) => ({ id, text, why: evidence.text, reach, workspaceId: workspaceIds[i] })));
      return { facts, offered };
    },
    decide: async (offered, decision) => {
      const { id, workspaceId } = offered;
      const { page } = await hostRequest<SuggestionDecisionResult>(environmentId, decision === "add" ? "playbook.suggestions.accept" : "playbook.suggestions.dismiss", { workspaceId, id });
      return decision === "add" ? page : null;
    },
  };
}
