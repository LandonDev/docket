// A preview page for `bun run ui:preview
// src/renderer/src/surfaces/ComputersView.preview.tsx#ComputersStates`:
// every fixture of the Computers page's body at its width, on the page's own
// fill. Rendered by nothing in the app.
import { ComputersPage, RestingVmPicture } from "./ComputersView";
import { restingVmTiles, type VmState } from "../lib/winvmWake";
import fixtures, { barStates, screenFaces } from "./ComputersView.fixtures";
import { Viewport } from "./threads/computer/Viewport";
import { registry } from "../lib/connection/registry";
import { takeOverKey, takeOverStore } from "../lib/takeOver";
import { useLayoutEffect } from "react";

// The list's glyphs read each computer's platform from the registry: the preview's computers, with no socket to open.
for (const [id, name, platform] of [
  ["env_pro", "MacBook Pro 16", "darwin"],
  ["env_mini", "Mac mini", "darwin"],
  ["env_gaming", "Gaming PC", "win32"],
  ["env_studio", "Studio", "darwin"],
  ["box", "The box", "linux"],
] as const)
  registry.add({ id, name, routes: [], credentialRef: null, platform }, { paused: true });

/** The page's header over its body: the stage's bar. */
const HEADER = 40;

export function ComputersStates({ only }: { only?: number[] }) {
  const shown = only ? only.map((i) => fixtures[i]).filter(Boolean) : fixtures;
  return (
    <div className="flex flex-col gap-8 p-4">
      {shown.map((fixture) => (
        <figure key={fixture.name} className="m-0 flex flex-col gap-2">
          <figcaption className="text-xs text-muted-foreground">{fixture.name}</figcaption>
          <div className="flex w-full flex-col border border-border bg-background" style={{ maxWidth: fixture.width, height: fixture.height + HEADER }}>
            <ComputersPage {...fixture.props} size={{ width: fixture.width, height: fixture.height }} />
          </div>
        </figure>
      ))}
    </div>
  );
}

// `#ComputersVm`: the Windows VM's tile on the stage while it is not awake, in each state, at the page's width.
export function ComputersVm() {
  const never = (): Promise<void> => new Promise(() => undefined);
  const states: { name: string; vm: VmState; stage: true }[] = [
    { name: "Asleep, his remembered pick: it waits for Wake in the bar", vm: { state: "asleep", cannot: null, error: null, since: new Date(2026, 11, 17, 13, 14).getTime() }, stage: true },
    { name: "Not set up", vm: { state: "none", cannot: null, error: null }, stage: true },
  ];
  return (
    <div className="flex flex-col gap-8 p-4">
      {states.map((state) => {
        const tiles = restingVmTiles({ box: state.vm }, [], () => "The box");
        return (
          <figure key={state.name} className="m-0 flex flex-col gap-2">
            <figcaption className="text-xs text-muted-foreground">{state.name}</figcaption>
            <div className="flex w-full flex-col border border-border bg-background" style={{ maxWidth: 960, height: 640 + HEADER }}>
              <ComputersPage
                tiles={tiles}
                remembered={tiles[0]?.id ?? null}
                onOpenSession={() => undefined}
                size={{ width: 960, height: 640 }}
                pictureOf={(tile, place) => <RestingVmPicture host="box" vm={tile.vm!} place={place} wake={never} />}
              />
            </div>
          </figure>
        );
      })}
    </div>
  );
}

// `#ComputersBarStates --props '{"width":1440,"height":900}'`: the page in every state of One bar (the prototypes'
// states.html and more.html), at a window's size: the body is the window less the 40px header.
export function ComputersBarStates({ width = 1440, height = 900 }: { width?: number; height?: number }) {
  return (
    <div className="flex flex-col gap-8 p-4">
      {barStates.map((state) => (
        <figure key={state.name} className="m-0 flex flex-col gap-2">
          <figcaption className="text-xs text-muted-foreground">{state.name}</figcaption>
          <div className="flex w-full flex-col border border-border bg-background" style={{ maxWidth: width, height }}>
            <ComputersPage {...state.props} size={{ width, height: height - HEADER }} />
          </div>
        </figure>
      ))}
    </div>
  );
}

// `#TakeOverBarStates`: the bar while Take over is confirming (busy Take over, keeping the earlier line) and after a failure (inline reason in foreground).
export function TakeOverBarStates({ mode = "taking" }: { mode?: "taking" | "failed" }) {
  // barStates[4] is the awake Windows VM driven by a thread ("Travel budget for nationals" / "Typing in Excel") with Take over + Stop.
  const awakeState = barStates[4]!;
  const tile = awakeState.props.tiles[0]!;
  const key = takeOverKey(tile);
  useLayoutEffect(() => {
    if (mode === "taking") {
      takeOverStore.setState({ byKey: { [key]: { status: "taking", since: Date.now(), attempt: 1 } } });
    } else {
      takeOverStore.setState({ byKey: { [key]: { status: "failed", reason: "The box did not answer. Try again once it is connected", at: Date.now() } } });
    }
    return () => takeOverStore.setState({ byKey: {} });
  }, [key, mode]);
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex w-full flex-col border border-border bg-background" style={{ maxWidth: 960, height: 420 }}>
        <ComputersPage {...awakeState.props} size={{ width: 960, height: 420 - HEADER }} />
      </div>
    </div>
  );
}

// `#ScreenFaces`: every face of a computer's whole screen on the stage, as many to a row as fit, each at least 360px.
export function ScreenFaces() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(360px,1fr))] gap-x-4 gap-y-8 p-4">
      {screenFaces.map((face) => (
        <figure key={face.name} className="m-0 flex flex-col gap-2">
          <figcaption className="text-xs text-muted-foreground">{face.name}</figcaption>
          <Viewport fill face={{ kind: "plate", plate: face.plate }} label="Mac mini" size={{ width: 1920, height: 1200 }} />
        </figure>
      ))}
    </div>
  );
}

