import type { ResourceView } from "@shared/contract-resources-made";
import type { SisterExchange } from "@shared/contract-sister";
import { createContext, useContext, useState } from "react";
import { FileText } from "../../../chrome/icons";
import { change, failed, SavedReader } from "../resources/actions";

/** The host her page lives on: set once at her face's root, read by each answer's rows. */
export const SisterHost = createContext<string | null>(null);

/**
 * The pages she filed into his Resources for this answer (docs/agents/sister.md "Her one act"): a row each, its kind
 * under its title as on the Resources list, opening in the saved-page reader the Resources list uses. Nothing when she
 * filed none.
 */
export function MadeResources({ exchange }: { exchange: SisterExchange }) {
  const host = useContext(SisterHost);
  const [shown, setShown] = useState<{ title: string; value: ResourceView } | null>(null);
  if (!host || !exchange.made?.length) return null;
  const open = (id: string, title: string) =>
    void change<ResourceView>(host, { act: "open", id }).then((value) => setShown({ title, value }), failed);
  return (
    <>
      <ul className="-mx-2 flex flex-col" data-made>
        {exchange.made.map((m) => (
          <li key={m.id}>
            <button
              type="button"
              onClick={() => open(m.id, m.name)}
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
      {shown && <SavedReader title={shown.title} value={shown.value} close={() => setShown(null)} />}
    </>
  );
}
