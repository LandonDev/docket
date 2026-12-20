import type { ResourceView } from "@shared/contract-resources-made";
import type { SisterExchange } from "@shared/contract-sister";
import { HTML_RENDER_MAX_HEIGHT } from "@shared/htmlRenderReference";
import { createContext, useContext } from "react";
import { FileText } from "../../../chrome/icons";
import { openHtmlRenderOverlay } from "../../../surfaces/htmlRenderOverlayStore";
import { change, failed } from "../resources/actions";

/** The host her page lives on: set once at her face's root, read by each answer's rows. */
export const SisterHost = createContext<string | null>(null);

/**
 * The pages she filed into his Resources for this answer (docs/agents/sister.md "Her one act"): a row each, its kind
 * under its title as on the Resources list, opening in the page viewer. Nothing when she filed none.
 */
export function MadeResources({ exchange }: { exchange: SisterExchange }) {
  const host = useContext(SisterHost);
  if (!host || !exchange.made?.length) return null;
  const open = (id: string) =>
    void change<ResourceView>(host, { act: "open", id }).then((value) => {
      if ("page" in value) openHtmlRenderOverlay({ ...value.page, height: HTML_RENDER_MAX_HEIGHT }, host);
    }, failed);
  return (
    <ul className="-mx-2 flex flex-col" data-made>
      {exchange.made.map((m) => (
        <li key={m.id}>
          <button
            type="button"
            onClick={() => open(m.id)}
            className="grid w-full grid-cols-[16px_minmax(0,1fr)] gap-x-3 rounded-md px-2 py-1.5 text-start outline-none hover:bg-(--chrome-hover) focus-visible:bg-(--chrome-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            <FileText className="mt-0.5 size-4 text-muted-foreground" />
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-[13px] leading-5 text-foreground">{m.name}</span>
              <span className="truncate text-xs leading-4 text-muted-foreground">Page</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
