import type { ResourceView } from "@shared/contract-resources-made";
import type { SisterExchange } from "@shared/contract-sister";
import { clockWords } from "@shared/etaWords";
import { createContext, useContext, useState } from "react";
import { SISTER_TITLE, type SisterSource } from "@shared/sister";
import { FileText } from "../../../chrome/icons";
import { change, failed, SavedReader } from "../resources/actions";
import { PageModal, type PageShown } from "../resources/page";

/** The host her page lives on: set once at her face's root, read by each answer's rows. */
export const SisterHost = createContext<string | null>(null);

/**
 * The pages she filed into his Resources for this answer (docs/agents/sister.md "Her one act"): a row each, its kind
 * under its title as on the Resources list, opening in the reader the Resources list uses: her page is a kit page, so it
 * opens in the page reader with the kit's wall, as in a thread. Nothing when she filed none.
 */
export function MadeResources({ exchange }: { exchange: SisterExchange }) {
  const host = useContext(SisterHost);
  const [shown, setShown] = useState<{ title: string; value: ResourceView } | null>(null);
  // Her page opens in this answer's own dialog: several open answers each hold their rows, and one press opens one.
  const [page, setPage] = useState<PageShown | null>(null);
  if (!host || !exchange.made?.length) return null;
  const open = (m: SisterSource) =>
    void change<ResourceView>(host, { act: "open", id: m.id }).then(
      (value) =>
        "page" in value
          ? setPage({ environmentId: host, ...value.page, made: m.changedAt === null ? SISTER_TITLE : `${SISTER_TITLE}, ${clockWords(m.changedAt, Date.now())}`, kit: true })
          : setShown({ title: m.name, value }),
      failed,
    );
  return (
    <>
      {/* A thing she made, not a line of her words: the transcript's own frame (a hairline, 12px radius, a rule
          between two), a row for each page, its name over its kind as on the Resources list. */}
      <div className="relative overflow-clip rounded-xl">
        <ul className="flex flex-col divide-y divide-border" data-made>
          {exchange.made.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => open(m)}
                className="grid w-full grid-cols-[16px_minmax(0,1fr)] gap-x-3 px-3 py-2 text-start outline-none select-none transition-colors duration-(--dur-hover) hover:bg-(--chrome-hover) focus-visible:bg-(--chrome-hover) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <FileText className="mt-0.5 size-4 text-muted-foreground" />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-[13px] leading-5 font-medium text-foreground">{m.name}</span>
                  <span className="truncate text-xs leading-4 text-muted-foreground">Page, in Resources</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <span aria-hidden className="pointer-events-none absolute inset-0 rounded-xl border border-border" />
      </div>
      {shown && <SavedReader title={shown.title} value={shown.value} close={() => setShown(null)} />}
      {page && <PageModal page={page} onClose={() => setPage(null)} />}
    </>
  );
}
