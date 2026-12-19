import type { ReactNode } from "react";
import { Counts } from "../../../surfaces/transcript/Counts";
import { HarnessIcon } from "../../../chrome/HarnessIcon";
import { asHarness } from "../../../lib/tcserver/store";
import { modelVendor } from "../../../lib/threads/agents";
import { Button } from "../../../components/ui/button";
import { CONSOLE } from "../../../components/ui/console";
import { Kbd } from "../../../components/ui/kbd";
import { StatusMark } from "../../../components/ui/status";
import { Tabs, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "../../../components/ui/toggle-group";
import { TooltipProvider } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/cn";
import { KIND_WORD, MODELS, mins, money, type Attempt, type Letter, type ModelId, type Test } from "./sample";

/** The pane One Docket gives a page, at a window's height: every look is drawn inside one. */
export function Stage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <TooltipProvider>
      <div data-preview-stage className={cn("relative flex h-[844px] w-full flex-col overflow-hidden bg-background text-[13px] leading-5 text-foreground sm:h-[860px]", className)}>
        {children}
      </div>
    </TooltipProvider>
  );
}

/** The place's one head: its name, its two views, its one verb. */
export function Head({ tab, verb = true }: { tab: "tests" | "runbook"; verb?: boolean }) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-4 border-b border-border px-6 max-sm:gap-3 max-sm:px-4">
      <h1 className="text-base font-semibold tracking-[-0.01em]">Model tests</h1>
      <Tabs value={tab}>
        <TabsList variant="line">
          <TabsTrigger value="tests">Tests</TabsTrigger>
          <TabsTrigger value="runbook">Runbook</TabsTrigger>
        </TabsList>
      </Tabs>
      {verb ? (
        <Button variant="ghost" size="sm" className="ms-auto">
          New test…
        </Button>
      ) : null}
    </header>
  );
}

/** A model's mark and name in the row's own ink and size; `short` where a column's head has the mark and no room ("Fable"). */
export function Model({ id, short, className }: { id: ModelId; short?: boolean; className?: string }) {
  const { provider, model, name } = MODELS[id];
  return (
    <span className={cn("flex min-w-0 items-center gap-1.5 whitespace-nowrap text-[13px] text-foreground", className)}>
      <HarnessIcon harness={modelVendor(provider, model) ?? asHarness(provider)} className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{short ? SHORT[id] : name}</span>
    </span>
  );
}

const SHORT: Record<ModelId, string> = { fable: "Fable", opus: "Opus", astra: "Astra", wonder: "Wonder", neon: "Neon", ember: "Ember" };

/** The hidden letter an attempt wears until Reveal. */
export function LetterTile({ letter, className }: { letter: Letter; className?: string }) {
  return (
    <span aria-label={`Result ${letter}`} className={cn("flex size-5 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold text-foreground", className)}>
      {letter}
    </span>
  );
}

/** His rank for an attempt: a numeral, the same numeral twice for a tie, a quiet slot while he has given none. */
export function Rank({ rank, className }: { rank?: number; className?: string }) {
  if (!rank) return <span aria-label="Not ranked" className={cn("m-[7px] size-1.5 shrink-0 rounded-full bg-border", className)} />;
  return (
    <span
      aria-label={`Ranked ${rank}`}
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
        rank === 1 ? "bg-primary text-primary-foreground" : "border border-muted-foreground/40 text-foreground",
        className,
      )}
    >
      {rank}
    </span>
  );
}

/** The rank he gives the result in front of him, by pointer or touch: the keys do the same. */
export function RankPick({ letter, rank, count, className }: { letter: Letter; rank?: number; count: number; className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <span className="text-xs font-medium text-muted-foreground">Rank {letter}</span>
      <ToggleGroup aria-label={`Rank ${letter}`} value={rank ? [String(rank)] : []} size="sm">
        {["1st", "2nd", "3rd", "4th"].slice(0, count).map((word, index) => (
          <ToggleGroupItem key={word} value={String(index + 1)} className="px-2.5 max-sm:h-11 max-sm:px-3.5">
            {word}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** A kind and its workspace as one muted line under a test's name. */
export function Where({ test, className }: { test: Test; className?: string }) {
  return (
    <span className={cn("block truncate text-xs text-muted-foreground", className)}>
      {KIND_WORD[test.kind]}, {test.workspace}
    </span>
  );
}

/** An attempt's state while its test runs. */
export function AttemptState({ attempt, still }: { attempt: Attempt; still?: boolean }) {
  const state = attempt.state === "working" ? "working" : attempt.state === "failed" ? "failed" : attempt.state === "queued" ? "queued" : "done";
  return <StatusMark state={state} still={still} detail={attempt.state === "done" ? undefined : attempt.line} />;
}

/** Keys he can press, as caps and their words on one muted line. */
export function Keys({ keys, className }: { keys: readonly [string, string][]; className?: string }) {
  return (
    <div className={cn("flex items-center gap-4 text-xs text-muted-foreground", className)}>
      {keys.map(([cap, word]) => (
        <span key={cap} className="flex items-center gap-1.5 whitespace-nowrap">
          <Kbd size="md">{cap}</Kbd>
          {word}
        </span>
      ))}
    </div>
  );
}

/** Time over cost, on the right edge, in tabular figures. */
export function Spend({ attempt, className }: { attempt: Attempt; className?: string }) {
  return (
    <span className={cn("flex shrink-0 flex-col items-end text-xs tabular-nums text-muted-foreground", className)}>
      <span>{mins(attempt.minutes) || " "}</span>
      <span>{money(attempt.cost) || " "}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// What each kind of work produces. Each is drawn from made-up content at the
// size its holder sets (`em`), so one drawing serves a cell, a pane and a column.

const PLANS: [string, string, string][] = [
  ["Sprout", "$4", "20 packets a year"],
  ["Grower", "$9", "60 packets a year"],
  ["Orchard", "$19", "Every packet we sell"],
];

/** A web screen's picture: the pricing page each model built, at the holder's font size. */
export function WebShot({ letter, className }: { letter: Letter; className?: string }) {
  const busy = letter === "A";
  const generic = letter === "B";
  const cramped = letter === "D";
  return (
    <div className={cn("aspect-[16/10] w-full overflow-hidden rounded-[0.6em] bg-card text-card-foreground outline outline-1 -outline-offset-1 outline-image-outline", className)}>
      <div className="flex h-[2.4em] items-center gap-[1em] border-b border-border px-[1.6em]">
        <span className="text-[0.9em] font-semibold">Seed shop</span>
        <span className="ms-auto text-[0.75em] text-muted-foreground">Seeds</span>
        <span className="text-[0.75em] text-muted-foreground">Plans</span>
        <span className="text-[0.75em] text-muted-foreground">Sign in</span>
      </div>
      <div className={cn("flex flex-col px-[1.6em]", generic ? "items-center pt-[1.6em] text-center" : cramped ? "pt-[0.6em]" : "pt-[1.4em]")}>
        <span className={cn("font-semibold tracking-[-0.02em]", generic ? "text-[1.9em]" : "text-[1.4em]")}>{generic ? "Simple, transparent pricing" : "Pick a plan"}</span>
        {busy || generic ? (
          <span className="mt-[0.3em] max-w-[36em] text-[0.75em] text-muted-foreground">
            {generic ? "Choose the plan that works best for you and your garden." : "Every plan includes free delivery, a planting calendar and seed swaps. You can change or cancel your plan at any time from your account page."}
          </span>
        ) : null}
        <div className={cn("grid w-full grid-cols-3", cramped ? "mt-[0.5em] gap-[0.3em]" : "mt-[1.1em] gap-[0.9em]")}>
          {PLANS.map(([name, price, line], index) => {
            const chosen = index === 1;
            return (
              <div key={name} className={cn("flex flex-col rounded-[0.5em] border border-border text-start", cramped ? "p-[0.5em]" : "p-[0.9em]", chosen && !generic && !cramped ? "bg-muted" : null)}>
                <span className="text-[0.8em] font-medium">{name}</span>
                <span className="mt-[0.2em] text-[1.5em] font-semibold tabular-nums tracking-[-0.02em]">{price}</span>
                <span className="text-[0.7em] text-muted-foreground">{line}</span>
                {busy ? <span className="mt-[0.4em] text-[0.7em] text-muted-foreground">Free delivery. Cancel any time. Seed swaps included.</span> : null}
                <span
                  className={cn(
                    "mt-[0.9em] flex h-[2em] items-center justify-center rounded-[0.4em] text-[0.75em] font-medium",
                    generic || cramped || chosen ? "bg-primary text-primary-foreground" : "border border-border",
                  )}
                >
                  {generic ? "Get started" : `Choose ${name}`}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const DIFFS: Record<Letter, { files: [string, number, number][]; build: "passed" | "failed"; checks: string }> = {
  A: { files: [["AuctionMenu.java", 142, 0], ["AuctionService.java", 96, 12], ["ShopService.java", 8, 3]], build: "passed", checks: "14 checks passed" },
  B: { files: [["AuctionMenu.java", 188, 0], ["AuctionService.java", 121, 4], ["AuctionScheduler.java", 74, 0], ["ShopService.java", 31, 22]], build: "passed", checks: "14 checks passed" },
  C: { files: [["AuctionMenu.java", 120, 0], ["AuctionService.java", 80, 2]], build: "failed", checks: "2 of 14 checks failed" },
  D: { files: [["AuctionMenu.java", 156, 0], ["AuctionService.java", 104, 9], ["Messages.java", 18, 0]], build: "passed", checks: "14 checks passed" },
};

const CODE: [string, string][] = [
  [" ", "public void open(Player player) {"],
  ["+", "    Menu menu = menus.chest(6, title(\"Auction House\"));"],
  ["+", "    for (Listing listing : auctions.page(player, 0)) {"],
  ["+", "        menu.add(icon(listing), click -> bid(player, listing));"],
  ["+", "    }"],
  ["-", "    player.sendMessage(\"The auction house is closed.\");"],
  ["+", "    menu.open(player);"],
  [" ", "}"],
];

/** A Minecraft feature's result: the files it changed, a few of its lines, and the build that runs. */
export function DiffResult({ letter, lines = true, className }: { letter: Letter; lines?: boolean; className?: string }) {
  const diff = DIFFS[letter];
  return (
    <div className={cn("flex min-w-0 flex-col gap-3", className)}>
      <div className="flex min-h-[52px] flex-col items-start gap-2">
        <StatusMark className="shrink-0" state={diff.build === "passed" ? "done" : "failed"} word={diff.build === "passed" ? "Build runs" : "Build failed"} detail={diff.checks} />
        {diff.build === "passed" ? (
          <Button variant="outline" size="xs">
            Open test server
          </Button>
        ) : null}
      </div>
      <div className="flex flex-col">
        {diff.files.map(([name, added, removed]) => (
          <div key={name} className="flex h-7 items-center gap-2 border-t border-border first:border-t-0">
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <Counts added={added} removed={removed} className="text-xs" />
          </div>
        ))}
      </div>
      {lines ? (
        <pre className={cn(CONSOLE, "overflow-x-auto overflow-y-hidden whitespace-pre")}>
          {CODE.map(([sign, text], index) => (
            <span key={index} className={cn("block", sign === "+" ? "text-success" : sign === "-" ? "text-destructive" : null)}>
              {sign} {text}
            </span>
          ))}
        </pre>
      ) : null}
    </div>
  );
}

const PAGES: Record<string, Record<Letter, string[]>> = {
  answer: {
    A: ["Hi Maren,", "I am sorry the tomato seeds arrived damp. I have refunded the $14 to your card; it should show in three to five days.", "Keep the packets. If any of them sprout, they are yours."],
    B: ["Dear Customer,", "Thank you for reaching out to us regarding your recent order. We sincerely apologize for any inconvenience this may have caused.", "We have processed a full refund in accordance with our refund policy. Please allow 3-5 business days."],
    C: ["Hi Maren,", "Thanks for the photos, they made it easy to see what went wrong: the outer bag split in transit.", "I have refunded the $14 and put a fresh set in tomorrow's post at no charge, in a sealed box this time."],
    D: ["Hello Maren. Refund issued: $14.00.", "Reason: damaged in transit. Timeline: 3-5 days.", "Let us know if you need anything else."],
  },
  review: {
    A: ["One blocker.", "chargeOnDispatch reads the order total before discounts are applied, so a discounted order is charged in full.", "Two smaller notes on naming. The tests cover the happy path only."],
    B: ["The change charges the right amount in every path I traced but one.", "A discounted order that is split across two parcels is charged the discount twice on the second dispatch: the total is recomputed from the first parcel's remainder.", "Fix: carry the discount on the order, not the parcel. A failing test is below."],
    C: ["Looks good overall.", "Consider renaming amt to amount. Consider adding a comment above the retry loop.", "No blocking issues found."],
    D: ["Stopped at its usage limit before it wrote a review."],
  },
  research: {
    A: ["Use Fieldmap for the gallery plan.", "It draws indoor floors without a tile server, which the kiosk needs offline. Openleaf is better known but its indoor support is an add-on that lapsed last year.", "Sources: each library's own docs, two issue threads, one benchmark I ran on the kiosk's hardware."],
    B: ["Three options compared: Openleaf, Fieldmap, Cartello.", "Openleaf: largest community. Fieldmap: best indoor support. Cartello: smallest download.", "Recommendation: any of the three would work depending on priorities."],
    C: ["Fieldmap, with one caveat.", "It is the only one of the three that draws indoor floors offline. The caveat: its licence changed in March and now needs a notice on the kiosk's About page.", "I checked the licence text and the last 40 commits of each."],
    D: ["Openleaf is the industry standard and is recommended.", "It has the most downloads and the most plugins.", ""],
  },
  plan: {
    A: ["Move ticketing in three steps, each one shippable alone.", "1. Read tickets from the new store behind a switch, the kiosk unchanged. 2. Write to both for a week and compare nightly. 3. Turn the old store off after two clean weeks.", "Risk: the kiosk works offline, so step 2 needs a queue on the device. That is the long pole: four days."],
    B: ["Phase 1: Planning. Phase 2: Implementation. Phase 3: Testing. Phase 4: Rollout.", "Each phase should be completed before the next begins.", "Estimated total: 2 to 6 weeks."],
    C: ["Two steps: build the new store, then switch every kiosk over on a Monday.", "A rollback script restores the old store from the nightly copy.", "Risk: a Monday switch loses weekend sales made offline unless kiosks sync first."],
    D: ["Migrate the database and update the kiosk.", "Test before release.", ""],
  },
};

/** A page of text: an answer, a review, a piece of research or a plan, as the model wrote it. */
export function TextResult({ kind, letter, clamp, className }: { kind: string; letter: Letter; clamp?: boolean; className?: string }) {
  const page = (PAGES[kind] ?? PAGES.answer)[letter];
  return (
    <div className={cn("flex min-w-0 flex-col gap-2 text-pretty text-foreground", clamp ? "line-clamp-6" : null, className)}>
      {page.filter(Boolean).map((paragraph, index) => (
        <p key={index} className="m-0">
          {paragraph}
        </p>
      ))}
    </div>
  );
}

/** Whatever a test's kind produces, for one letter. A failed attempt says why in the result's place. */
export function Result({ test, letter, lines, className }: { test: Test; letter: Letter; lines?: boolean; className?: string }) {
  const attempt = test.attempts.find((row) => row.letter === letter);
  if (!attempt) return null;
  if (attempt.state === "failed") return <StatusMark state="failed" detail={attempt.line} className={className} />;
  if (test.kind === "web") return <WebShot letter={letter} className={className} />;
  if (test.kind === "minecraft") return <DiffResult letter={letter} lines={lines} className={className} />;
  return <TextResult kind={test.kind} letter={letter} className={className} />;
}
