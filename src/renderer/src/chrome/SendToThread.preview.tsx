// bun run ui:preview src/renderer/src/chrome/SendToThread.preview.tsx#SendToThreadPreview --shot --fresh
// Send to thread… and Report to Docket in each of their states, with no dialog round them (docs/DESIGN.md "Send to
// thread"): the list as it opens, narrowed by his words, nothing found; the line for his words, empty and written;
// a report, and the first report's pick. Made-up threads. Rendered by nothing in the app.
import { useRef, type ReactNode } from "react";
import { previewNoop, previewSession } from "../lib/previewHost.preview";
import type { SessionMeta } from "../lib/tcserver/types";
import { PickerFrame, PickerNote } from "./PickerDialog";
import { SendEnd, SendQuote, SendTo, ThreadRows } from "./SendToThread";

const MASTERS: SessionMeta[] = [
  previewSession({ id: "m-core", title: "TempCode Core", isMaster: true }),
  previewSession({ id: "m-work", title: "Work workspaces", isMaster: true }),
  previewSession({ id: "m-cosmic", title: "Cosmic admin v2", isMaster: true }),
];
const THREADS: SessionMeta[] = [
  previewSession({ id: "t-r", title: "R files open as plain text", threadType: "chat" }),
  previewSession({ id: "t-plan", title: "Plan the picker for moving a thread to another computer and back", threadType: "planning" }),
  previewSession({ id: "t-build", title: "Build the menu bar item", threadType: "implementation" }),
  previewSession({ id: "t-find", title: "How other chat apps forward a message", threadType: "research" }),
];
const WHERE: Record<string, string> = { "m-core": "Docket, on the box", "m-work": "Docket, on the box", "m-cosmic": "Cosmic", "t-r": "Purdue", "t-plan": "Docket, on the box", "t-build": "Docket", "t-find": "Docket" };
const whereOf = (meta: SessionMeta): string => WHERE[meta.id] ?? "";

const REPLY =
  "The .R files open as plain text because the Files place asks the editor by extension, and R has no entry in the list.\n\nTwo fixes: add R to the code kinds, or fall back to the code editor for any text file the list does not name.\n\nI have not changed anything yet.";

function Frame({ caption, label, query = "", leading, hint, trailing, rule, children }: { caption: string; label: string; query?: string; leading?: ReactNode; hint?: string; trailing?: ReactNode; rule?: boolean; children: ReactNode }) {
  const search = useRef<HTMLInputElement>(null);
  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <figcaption className="text-xs text-muted-foreground">{caption}</figcaption>
      <div className="min-w-0 rounded-2xl bg-popover p-1 text-popover-foreground ring-1 ring-border">
        <PickerFrame label={label} search={search} query={query} onQuery={previewNoop} onSearchKey={previewNoop} leading={leading} hint={hint} trailing={trailing} rule={rule}>
          {children}
        </PickerFrame>
      </div>
    </figure>
  );
}

const to = (title: string) => <SendTo title={title} />;

export function SendToThreadPreview() {
  return (
    <div className="grid max-w-[1160px] gap-6 md:grid-cols-2">
      <Frame caption="Send to thread: as it opens" label="Send to thread">
        <ThreadRows id="p-open" rows={{ masters: MASTERS, threads: THREADS }} active={0} whereOf={whereOf} onActive={previewNoop} onPick={previewNoop} />
      </Frame>
      <Frame caption="Narrowed by his words" label="Send to thread" query="plan">
        <ThreadRows id="p-find" rows={{ masters: [], threads: [THREADS[1]!] }} active={0} whereOf={whereOf} onActive={previewNoop} onPick={previewNoop} />
      </Frame>
      <Frame caption="His line, empty: Enter sends the message alone" label="Add a line" leading={to("TempCode Core")} hint="Add a line" trailing={<SendEnd report={false} onSend={previewNoop} />}>
        <SendQuote text={REPLY} />
      </Frame>
      <Frame caption="His line, written" label="Add a line" query="Tell me exactly what is happening with R files" leading={to("TempCode Core")} hint="Add a line" trailing={<SendEnd report={false} onSend={previewNoop} />}>
        <SendQuote text={REPLY} />
      </Frame>
      <Frame caption="Report to Docket: the master Settings names" label="Add a line" leading={to("Work workspaces")} hint="Add a line" trailing={<SendEnd report onSend={previewNoop} />}>
        <SendQuote text="It asked me to press Send twice." />
      </Frame>
      <Frame caption="The first report: which master takes them" label="Pick a master for reports">
        <ThreadRows id="p-first" rows={{ masters: MASTERS, threads: [] }} active={1} whereOf={whereOf} onActive={previewNoop} onPick={previewNoop} />
      </Frame>
      <Frame caption="Nothing found" label="Send to thread" query="zebra">
        <PickerNote>No thread matches</PickerNote>
      </Frame>
    </div>
  );
}
