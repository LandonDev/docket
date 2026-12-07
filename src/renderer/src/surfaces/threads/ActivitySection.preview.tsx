// bun run ui:preview src/renderer/src/surfaces/threads/ActivitySection.preview.tsx#Scenes --fresh --shot --shot-widths 1040
// The Activity section beside the thread's own line, at a panel's size, on the real waits of the fixtures: what a
// reader sees when a thread has been busy for half an hour. Still: a fixed clock and a stand-in console.
import type { ReactNode } from "react";
import type { Busy } from "@server/shared/events";
import { WatchingLine } from "../transcript/TurnEnd";
import { ActivityRows } from "./ActivitySection";
import { SCENES, SCENE_NOW } from "./ActivitySection.fixtures";

export const previewClock = SCENE_NOW;

const SAID: Record<keyof typeof SCENES, { title: string; said: string; height: number }> = {
  suite: { title: "A 42-minute test run, mid-way", said: "The fix is in. I started the whole suite and the bundle check in the background and will report when they end.", height: 340 },
  hung: { title: "A hung build", said: "The package tests are running; I am waiting for their exit line.", height: 260 },
  three: { title: "Three at once, and one that just failed", said: "Both packages are building. The gate runs beside them and I follow the local run's milestones.", height: 460 },
  unstarted: { title: "A command that never started", said: "The run has ended. Reading its final reply.", height: 220 },
  justEnded: { title: "Nothing runs; what just failed", said: "The Linux package failed to build: the disk is full. I have stopped here.", height: 240 },
};

function Frame({ title, height, children }: { title: string; height: number; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-[13px] font-medium text-foreground">{title}</h3>
      <div className="flex overflow-hidden rounded-lg border border-border bg-background" style={{ height }}>
        {children}
      </div>
    </section>
  );
}

/** Each scene: the thread's last words and its line on the left, the Activity section in a 460px panel on the right. */
export function Scenes() {
  return (
    <div className="flex w-[1000px] flex-col gap-6 p-4">
      {(Object.keys(SCENES) as (keyof typeof SCENES)[]).map((name) => {
        const scene = SCENES[name];
        const busy = (scene.meta as { busyWith?: Busy }).busyWith;
        return (
          <Frame key={name} title={SAID[name].title} height={SAID[name].height}>
            <div className="flex min-w-0 flex-1 flex-col justify-end gap-1 px-8 py-4">
              <p className="max-w-[440px] text-sm leading-[22px] text-foreground">{SAID[name].said}</p>
              {busy ? (
                <WatchingLine line={busy.line} since={busy.since ?? null} life={busy} notStarted={busy.notStarted} onOpen={() => {}} />
              ) : (
                <div className="flex h-7 items-center text-[13px] text-muted-foreground">Worked for 31m 12s</div>
              )}
            </div>
            <aside className="flex w-[460px] shrink-0 flex-col border-l border-border bg-sidebar">
              <ActivityRows {...scene} />
            </aside>
          </Frame>
        );
      })}
    </div>
  );
}
