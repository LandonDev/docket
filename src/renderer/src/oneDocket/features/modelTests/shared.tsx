import { DialogFooter } from "../../../chrome/ConfirmDialog";
import { CheckRow, Field } from "../../../chrome/DialogField";
import { ChevronDown } from "../../../chrome/icons";
import { Modal, ModalBody } from "../../../chrome/Modal";
import { ChoiceSelect } from "../../../components/choice-select";
import { ChoiceToggle } from "../../../components/choice-toggle";
import { CONSOLE } from "../../../components/ui/console";
import { Input } from "../../../components/ui/input";
import { StatusMark } from "../../../components/ui/status";
import { Textarea } from "../../../components/ui/textarea";
import { cn } from "../../../lib/cn";
import { Model } from "./parts";
import { KINDS, KIND_WORD, SUITE, type Kind, type ModelId } from "./sample";

const idle = (): void => {};

const FACT: Partial<Record<ModelId, string>> = {
  fable: "12% left, resets 3:10 PM",
  neon: "On the box only",
  ember: "New",
};

/**
 * Screen 1, the same in every look: a test made from nothing, or from a past
 * thread in one press (the thread menu's "Make a test from this…"), which
 * fills every field from the thread and can keep its result as one attempt.
 */
export function MakeTest({ from = false }: { from?: boolean }) {
  const kind: Kind | "" = from ? "web" : "";
  const start = from ? "repo" : "nothing";
  const picked = new Set<ModelId>(from ? ["fable", "opus", "astra", "wonder"] : ["fable", "opus", "astra"]);
  return (
    <Modal title="New test" description={from ? "From the thread Rebuild the cart drawer" : undefined} size="md" onClose={idle}>
      <ModalBody>
        <Field label="Title">
          <Input defaultValue={from ? "Rebuild the cart drawer" : ""} placeholder="What the models are asked to make" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Workspace">
            <ChoiceSelect label="Workspace" className="w-full" value={from ? "seed" : ""} onChange={idle}
              options={[{ value: "", label: "Choose…" }, { value: "seed", label: "Seed shop" }, { value: "orchard", label: "Orchard SMP" }, { value: "museum", label: "Museum" }]} />
          </Field>
          <Field label="Kind of work">
            <ChoiceSelect label="Kind of work" className="w-full" value={kind} onChange={idle}
              options={[{ value: "", label: "Choose…" }, ...KINDS.map((value) => ({ value, label: KIND_WORD[value] }))]} />
          </Field>
        </div>
        <Field label="Brief">
          <Textarea rows={from ? 4 : 3} className="max-sm:max-h-[5.5rem]" placeholder="The words every model gets, and nothing else"
            defaultValue={from ? "The cart drawer opens from the right over the page. Rebuild it on the shop's own kit: a line per packet with its count, a total, one button to check out. Keep the drawer open while a count changes." : ""} />
        </Field>
        <Field label="Starts from">
          <ChoiceToggle label="Starts from" value={start} onChange={idle}
            options={[{ value: "repo", label: "A repo at a commit" }, { value: "files", label: "Files" }, { value: "nothing", label: "Nothing" }]} />
        </Field>
        {from ? (
          <div className="-mt-2 grid grid-cols-2 gap-3">
            <ChoiceSelect label="Repo" className="w-full" value="site" onChange={idle} options={[{ value: "site", label: "Seed shop site" }]} />
            <ChoiceSelect label="Commit" className="w-full" value="start" onChange={idle} options={[{ value: "start", label: "Where the thread began, Dec 12" }]} />
          </div>
        ) : null}
        <div className="flex flex-col">
          <span className="text-xs font-medium text-muted-foreground">Models</span>
          <div className="mt-1 grid grid-cols-2 gap-x-6 max-sm:grid-cols-1">
            {SUITE.map((id) => (
              <div key={id} className="flex items-center gap-3">
                <CheckRow className="min-w-0 flex-1" checked={picked.has(id)} onCheckedChange={idle} label={<Model id={id} />} />
                {FACT[id] ? <span className={cn("shrink-0 text-xs", id === "fable" ? "text-warning" : "text-muted-foreground")}>{FACT[id]}</span> : null}
              </div>
            ))}
          </div>
          {from ? <CheckRow className="mt-2" checked onCheckedChange={idle} label="Keep the thread's own result as Opus 5.5's attempt" /> : null}
        </div>
      </ModalBody>
      <DialogFooter onCancel={idle} confirmLabel="Start test" disabled={!from} />
    </Modal>
  );
}

const CARD = `Runbook for a web screen. From Landon's blind rankings: 9 tests judged, the last on Dec 18.

Fable 5.2         won 6   "Gets spacing and hierarchy right without being told."
Opus 5.5          won 2   "Close, but over-explains in the screen's words."
GPT-6.3 Astra     won 1   "Works and looks generic."
Muse Wonder 1.0   won 0

Right now
Fable 5.2 has 12% left, resets 3:10 PM.
Gemini 4 Neon runs on the box only.
Muse Ember 1.1 is new: judged on 1 of 16 tests, no finding yet.

Other kinds
Minecraft feature: GPT-6.3 Astra.  Written answer: Fable 5.2.  Review: Opus 5.5.
Research: Opus 5.5, only 4 judged.  Plan: Fable 5.2.

This is advice from his own judging, not a rule. The pick is yours.`;

/**
 * Screen 5, the same in every look: what a thread reads at the moment it
 * picks a model for a helper. One card for the kind of work at hand, then the
 * thread's own choice in its own words.
 */
export function ThreadCard() {
  return (
    <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col px-6 py-8 text-sm leading-[22px] max-sm:px-4">
        <p className="m-0">The pricing table is a screen of its own, so I will hand it to a helper. Reading the runbook before I pick its model.</p>
        <div className="mt-3 flex h-7 items-center gap-2 text-[13px] text-muted-foreground">
          <span>Read the runbook for a web screen</span>
          <ChevronDown className="size-3.5" />
        </div>
        <pre className={cn(CONSOLE, "mt-1 overflow-x-auto overflow-y-hidden whitespace-pre text-foreground")}>{CARD}</pre>
        <p className="m-0 mt-4">
          Starting it on Fable 5.2: it leads on web screens and the table is small enough to finish inside the 12% it has left. If it stops at the limit I will hand the rest to Opus 5.5.
        </p>
        <div className="mt-3 flex h-8 items-center gap-3 border-y border-border text-[13px]">
          <StatusMark state="working" word={false} />
          <span className="min-w-0 flex-1 truncate">Build the pricing table</span>
          <Model id="fable" className="text-xs text-muted-foreground" />
        </div>
      </div>
    </div>
  );
}
