// Every state of the Computers page, for `bun run ui:preview
// src/renderer/src/surfaces/ComputersView.preview.tsx#ComputersStates`
// and the dom test that keeps them honest. The pictures are the recorded app
// fixtures (src/main/server/computer/fixtures/apps): scratch content only.
import type { ReactNode } from "react";
import { screenRows, tileKey, type ComputerTile, type ScreenGroup } from "../lib/computers";
import { SCREEN_DRIVE_ENDED, screenTile } from "../lib/screens";
import { screenDriveLine, screenDriveRefusal } from "@server/shared/video/screen";
import { lostPlate, screenAwayPlate, stoppedPlate, type ComputersPageProps, type Place } from "./ComputersView";
import { SCREEN_LOCKED } from "../lib/screens";
import { hostState, type HostLink } from "@shared/hostState";
import { drawnPixelated, fitStage, type PictureKind } from "../lib/stageLayout";
import { VM_STILL, tile } from "./threads/computer/FullWindow.fixtures";
import { PIXELATED, Viewport, ViewportLine, pictureClass, type PlateProps } from "./threads/computer/Viewport";
import { restingVmTiles, type VmState } from "../lib/winvmWake";

const still = (app: string, state: string): string => new URL(`../../../main/server/computer/fixtures/apps/${app}/${state}/window.jpg`, import.meta.url).href;
const noop = (): void => {};

const SHOTS: Record<string, { src: string; width: number; height: number }> = {
  vm: { src: VM_STILL, width: 1280, height: 800 },
  page: { src: still("finder", "folder"), width: 1200, height: 800 },
  doc: { src: still("textedit", "doc"), width: 1206, height: 1010 },
};

/** A still in the live picture's place, in the same box, sized as the place sizes the live one. */
export const shot = (name: keyof typeof SHOTS, label: string, kind: PictureKind = "window") => (place: Place): ReactNode => {
  const s = SHOTS[name];
  const fit = place.stage ? fitStage(place.room, s, 2, kind) : null;
  return (
    <div data-slot="computer-picture-room" style={fit ? { width: fit.width } : undefined} className={fit ? (drawnPixelated(fit.width, s, 2) ? PIXELATED : undefined) : "w-full"}>
      <Viewport fill face={{ kind: "live", drawn: true, picture: <img src={s.src} alt="" draggable={false} className={pictureClass(true)} /> }} label={label} size={s} />
    </div>
  );
};
const sized = (node: ReactNode) => (place: Place): ReactNode => {
  const fit = place.stage ? fitStage(place.room, null, 2) : null;
  return <div style={fit ? { width: fit.width } : undefined} className={fit ? undefined : "w-full"}>{node}</div>;
};
const elsewhere = (machine: string) => sized(<Viewport fill face={{ kind: "none" }} label={`Shown on ${machine} only`} line={<ViewportLine words={`Shown on ${machine} only`} />} />);
// The page's own stopped face (`stoppedPlate`): a plate with Retry, as every face of the stage.
const ended = () => sized(<Viewport fill face={{ kind: "plate", plate: stoppedPlate({ status: "ended", reason: "error" }, null, noop) }} label="Live view" />);
const coming = sized(<Viewport fill face={{ kind: "skeleton" }} label="Live view" size={{ width: 1280, height: 800 }} />);

const browser = tile({ entry: { ...tile().entry, row: { ...tile().entry.row, lastCallAt: 30 } } });
const mac = tile({ id: "local\nt2", title: "Tidy the Downloads folder", doing: "Reading Finder", where: "Landon's MacBook", browser: false, pane: "t2", computer: "window:t2" });
const driven = tile({ id: "box\nt3", title: "Renew the parking permit", doing: null, driving: true, pane: "t3", computer: "browser:t3" });
const studioDriven = tile({ id: "box\nt4", title: "Export the March invoices from the accounting app", doing: "Clicking Export in Numbers", where: "Studio", browser: false, shownOn: "Studio", pane: "t4", computer: "window:t4" });
const asking = tile({
  id: "local\nt6",
  title: "Trailer review round 3",
  doing: null,
  where: "Landon's MacBook",
  browser: false,
  pane: "t6",
  computer: "window:t6",
  entry: { ...tile().entry, host: "local", row: { ...tile().entry.row, threadId: "t6", lastCallAt: 2, asking: { line: "Allow Frame.io to be used?" } } },
});
const vm = tile({
  id: "box\nvm:windows",
  title: "Windows VM",
  doing: null,
  driving: true,
  browser: false,
  pane: "vm:windows",
  computer: "vm:windows",
  entry: { ...tile().entry, previewKey: "vm:windows", row: { ...tile().entry.row, threadId: "vm:windows", computer: "vm:windows", driver: "owner", apps: [{ name: "Windows VM", bundleId: null, window: null }] } },
});
const stopped = tile({ id: "box\nt5", title: "Book the arena for Saturday", doing: "Filling in the booking form", pane: "t5", computer: "browser:t5" });

// Screens' list: five computers he may watch (his order, the Windows VM where the box stands), then what agents drive.
const sharp = { sharp: {}, driving: {} };
const pro = screenTile("env_pro", "MacBook Pro 16", sharp);
const mini = screenTile("env_mini", "Mac mini", sharp);
const gaming = screenTile("env_gaming", "Gaming PC", sharp);
const studio = screenTile("env_studio", "Studio", sharp);
const restingVm = restingVmTiles({ box: { state: "asleep", cannot: null, error: null, since: 1 } }, [], () => "the box")[0]!;
/** The computers in his order; the box is listed for where its VM stands, its own screen is not. */
const MACHINES = [
  { id: "env_pro", name: "MacBook Pro 16", screen: true },
  { id: "env_mini", name: "Mac mini", screen: true },
  { id: "env_gaming", name: "Gaming PC", screen: true },
  { id: "box", name: "The box", screen: false },
  { id: "env_studio", name: "Studio", screen: true },
];
/** Each computer's one word, as `hostWords` says it: the Gaming PC asleep, Studio offline. */
const WORDS: Record<string, string> = { env_gaming: "Asleep", env_studio: "Offline" };
const listed = (sessions: readonly ComputerTile[], vms: Record<string, VmState> = { box: restingVm.vm! }): ScreenGroup[] =>
  screenRows(MACHINES, {}, vms, sessions).map((g) => ({ ...g, rows: g.rows.map((r) => (r.kind === "screen" && WORDS[r.host] ? { ...r, word: WORDS[r.host]! } : r)) }));
const computers = [pro, mini, gaming, studio, restingVm];

const pictures = new Map<string, (place: Place) => ReactNode>([
  [stopped.id, ended()],
  [browser.id, shot("page", "Live view of Expense report in Chromium")],
  [mac.id, shot("doc", "Live view of Untitled in TextEdit")],
  [driven.id, shot("page", "Live view of Parking in Chromium")],
  [asking.id, shot("doc", "Live view of Review in Frame.io")],
  [studioDriven.id, elsewhere("Studio")],
  [vm.id, shot("vm", "Live view of Windows VM", "screen")],
  [mini.id, shot("vm", "Live view of Mac mini", "screen")],
]);
const pictureOf = (t: ComputerTile, place: Place): ReactNode => (pictures.get(t.id) ?? coming)(place);

export interface ComputersFixture {
  name: string;
  /** the page's body: the window less the rail and the 40px header */
  width: number;
  height: number;
  props: ComputersPageProps;
}

const page = (sessions: ComputerTile[], more: Partial<ComputersPageProps> = {}): ComputersPageProps => ({ tiles: [...computers, ...sessions], groups: listed(sessions), onOpenSession: noop, pictureOf, remembered: null, ...more });

const fixtures: ComputersFixture[] = [
  { name: "Five computers, Mac mini on the stage, two things driven", width: 760, height: 520, props: page([browser, mac], { remembered: mini.id }) },
  { name: "Nothing picked: the stage asks for a pick", width: 760, height: 440, props: page([]) },
  { name: "A card waits: its thread has the stage as the page opens", width: 760, height: 520, props: page([browser, asking]) },
  { name: "Before the box answers: the list's rows and the stage in bones", width: 760, height: 440, props: { tiles: [], onOpenSession: noop, pictureOf, state: { kind: "reading" }, remembered: null } },
  { name: "A narrow page: the list under the stage", width: 520, height: 760, props: page([browser], { remembered: mini.id }) },
  { name: "A smaller window (900×700): the thing driven last on the stage", width: 660, height: 660, props: page([browser, mac, studioDriven]) },
  { name: "He drives the page on the stage", width: 760, height: 520, props: page([driven, mac]) },
  { name: "A picture that stopped, and can be tried again", width: 660, height: 500, props: page([stopped]) },
  { name: "Nothing is being driven and no computer to watch", width: 820, height: 400, props: { tiles: [], onOpenSession: noop, pictureOf, remembered: null } },
];

export default fixtures;

/** The VM's picture box with its plate over the desk it slept on, sized as the place sizes the live one. */
const plated = (plate: PlateProps) => (place: Place): ReactNode => {
  const fit = place.stage ? fitStage(place.room, SHOTS.vm, 2, "screen") : null;
  return (
    <div data-slot="computer-picture-room" style={fit ? { width: fit.width } : undefined} className={fit ? undefined : "w-full"}>
      <Viewport fill face={{ kind: "plate", plate }} label="Windows VM" size={SHOTS.vm} />
    </div>
  );
};
const vmAt = (state: VmState["state"], more: Partial<VmState> = {}): VmState => ({ state, cannot: null, error: null, display: { screen: "fit", detail: "sharp", canResize: true }, ...more });
const idleVm = tile({ ...vm, driving: false, idle: true, entry: { ...vm.entry, row: { ...vm.entry.row, driver: undefined, idle: true } } });
const threadVm = tile({ ...vm, title: "Travel budget for nationals", doing: "Typing in Excel", driving: false, idle: false, entry: { ...vm.entry, row: { ...vm.entry.row, threadId: "t7", driver: undefined } } });
const resting = (state: VmState): ComputerTile => tile({ ...idleVm, vm: state });
const vmShot = shot("vm", "Live view of Windows VM", "screen");
const one = (t: ComputerTile, picture: (place: Place) => ReactNode, more: Partial<ComputersPageProps> = {}): ComputersPageProps => ({ tiles: [t], remembered: tileKey(t, [t]), onOpenSession: noop, pictureOf: (_t, place) => picture(place), vms: { box: t.vm ?? vmAt("awake") }, ...more });

/** One bar in every state (the prototypes' states.html and more.html). */
export const barStates: { name: string; props: ComputersPageProps }[] = [
  { name: "Asleep: the desk washed back, since when, and Wake after his own Sleep", props: one(resting(vmAt("asleep", { heldAsleep: true })), plated({ title: "Asleep", detail: "Since 1:14 PM", still: VM_STILL })) },
  { name: "Waking, counted against the usual wake", props: one(resting(vmAt("waking")), plated({ title: "Waking the Windows VM", detail: "6 s of about 13", spin: true, still: VM_STILL })) },
  { name: "Connecting: the last picture under a lighter wash", props: one(idleVm, plated({ title: "Connecting", spin: true, still: VM_STILL, light: true })) },
  { name: "Idle: the delay a quiet number, Take over the one press", props: one(idleVm, vmShot, { reading: { delayMs: 31, fps: 60, picture: { width: 2912, height: 1868, scale: 2 }, link: "good" } }) },
  { name: "A thread drives: its title leads and goes to the thread", props: one(threadVm, vmShot, { reading: { delayMs: 33, fps: 58, link: "good" } }) },
  { name: "He drives: Keys, the menu, Hand back with its key cap", props: one(vm, vmShot, { reading: { delayMs: 31, fps: 60, link: "good" } }) },
  { name: "Link poor: the number gives way to two words", props: one(vm, vmShot, { reading: { delayMs: 212, fps: 22, link: "poor" } }) },
  // The host's link down past its grace (`held`, as the page's `useHostHeld` reads it): the bar keeps every press in
  // place, Stop too, disabled, the link's words their tip.
  { name: "Lost: the last picture washed back while the page tries again, every press held in place", props: one(threadVm, plated({ title: "Reconnecting to the box…", detail: "Try 2 of 5", spin: true, still: VM_STILL }), { held: "Reconnecting to the box…" }) },
  { name: "Not set up: the plate on the bare box, one press to Settings", props: one(resting(vmAt("none")), plated({ title: "The Windows VM is not set up" })) },
  { name: "The box's page on the stage: Take over, no VM menu", props: { tiles: [browser, mac], onOpenSession: noop, pictureOf, reading: { delayMs: 28, fps: 60, link: "good" } } },
  { name: "A Mac's window on the stage: Stop alone, in its own shape", props: { tiles: [{ ...mac, entry: { ...mac.entry, row: { ...mac.entry.row, lastCallAt: 40 } } }], onOpenSession: noop, pictureOf } },
  { name: "Nothing driven: the header says the page's name", props: { tiles: [], onOpenSession: noop } },
  // A whole screen whose Take over Mac mini refused: the computer's why on the bar's line, the picture kept as it was.
  {
    name: "Take over refused while Mac mini is in use: why and the way through on the line, the picture kept",
    props: one(screenTile("env_mini", "Mac mini", { ...sharp, refused: { env_mini: screenDriveLine(screenDriveRefusal.here("Mac mini")) } }), shot("page", "Live view of Mac mini", "screen")),
  },
  {
    name: "Take over ended on Mac mini as the drive stream opened",
    props: one(screenTile("env_mini", "Mac mini", { ...sharp, refused: { env_mini: SCREEN_DRIVE_ENDED } }), shot("page", "Live view of Mac mini", "screen")),
  },
];

/** Mac mini's state, for its faces: `hostState`'s fold with the link given. */
const miniIn = (link: HostLink) => ({ ...hostState({ id: "env_mini", name: "Mac mini" }), link });
const nineFourteen = new Date(2026, 11, 17, 9, 14).getTime();
const refusedFace = (refused: "unsupported" | "failed" | "permission" | "off"): PlateProps =>
  stoppedPlate({ status: "ended", reason: "refused", refused }, null, noop, { name: "Mac mini", onUpdates: noop });
const lost = lostPlate("Mac mini", 1);

/**
 * Every face a whole screen's stage has (docs/DESIGN.md "The faces"; the plan's table, a row each), made by the page's
 * own rules, for `#ScreenFaces`. Up and In use are the live picture; the Windows VM's faces are `barStates` and `#ComputersVm`.
 */
export const screenFaces: { name: string; plate: PlateProps }[] = [
  { name: "Offline", plate: screenAwayPlate(miniIn({ is: "offline", since: nineFourteen }), nineFourteen + 3_600_000)! },
  { name: "Asleep", plate: screenAwayPlate(miniIn({ is: "asleep" }))! },
  { name: "Its key refused", plate: screenAwayPlate(miniIn({ is: "refused" }))! },
  { name: "Locked", plate: { title: SCREEN_LOCKED } },
  { name: "Its link dropped", plate: { title: lost.title, detail: lost.detail, spin: lost.spin } },
  { name: "An old Docket there", plate: refusedFace("unsupported") },
  { name: "Its capture failed", plate: refusedFace("failed") },
  { name: "No Screen Recording grant", plate: refusedFace("permission") },
  { name: "Its watch switch off", plate: refusedFace("off") },
  { name: "Stopped there", plate: stoppedPlate({ status: "ended", reason: "closed" }, null, noop, { name: "Mac mini" }) },
];

