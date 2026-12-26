import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lineOf, pastTheLists, pastTheListsIn, unaskedReads, unaskedReadsIn } from "./threadReads.test-support";
import { CALLER_ASKS, HELD_ALREADY, PAST_THE_LISTS } from "./threadReadsList.test-support";

/*
 * An archived thread is in no list this window holds. A part that names one by its id and asks no host for it shows "A
 * thread", or takes it for one that is gone. So each function that reads a thread by its id asks (`useNamed`,
 * `useTitlesOf`, `useWanted`), or stands in threadReadsList.test-support.ts under the reason it need not.
 *
 * What it cannot see: a function that asks for one id and reads another, a read made before the ask and not again
 * after it, and a new caller of a door whose line said its reason holds whoever calls. Those the window counts as it runs (tcserver/unaskedNames.ts).
 *
 * The second guard keeps threads that are only named out of the lists. It goes by the words `metasNamed`, `changes.ids`
 * and `({ ids })`: a reader that takes a change under another name, or hands its ids on, it does not see.
 */

const reads = (code: string, ...parts: string[]): string[] => unaskedReads("a.tsx", code, new Set(parts)).map((one) => lineOf(one).slice(6));

describe("the thread reads guard", () => {
  it("finds no function that reads a thread by its id, neither asks for it nor stands on the list", () => {
    const listed = new Set(Object.values(HELD_ALREADY).flatMap((files) => Object.entries(files).flatMap(([file, lines]) => lines.map((line) => `${file}#${line}`))));
    const found = unaskedReadsIn(join(__dirname, ".."), new Set(CALLER_ASKS));
    const keys = found.map(lineOf);
    const say = (one: (typeof found)[number]) =>
      `${lineOf(one)}, line ${one.line}: ${one.door ? "its caller gives the id. Ask here with useNamed, or put it in CALLER_ASKS so that each caller is held to it, or list it with a reason that is true whoever calls" : "ask with useNamed, or give it a line and a reason"}`;
    expect(found.filter((_, i) => !listed.has(keys[i]!)).map(say)).toEqual([]);
    expect([...listed].filter((line) => !keys.includes(line)), "lines of the list that nothing in the code answers to any more").toEqual([]);
  });

  it("finds no file that reads threads past the lists (`metas()` leaves out one that is only named) and does not say why", () => {
    expect(pastTheListsIn(join(__dirname, ".."))).toEqual(Object.keys(PAST_THE_LISTS).sort());
    for (const code of ["const all = useSessionMetasNamed();", "sessionStore.metasNamed()", "for (const id of changes.ids) add(id);", "sessionStore.onMetaChange(({ ids }) => draw(ids));"]) expect(pastTheLists(code)).toBe(true);
    expect(pastTheLists("const all = useSessionMetas(); const ids = all.map((m) => m.id);")).toBe(false);
  });

  it("sees a read by the store, by a hook, by a reader handed on, and in the whole list", () => {
    expect(reads("function A({ id }) { return sessionStore.metaOf(id)?.title; }")).toEqual(["A: metaOf"]);
    expect(reads("const A = ({ id }) => useSessionMetaValue(id, (meta) => meta.title);")).toEqual(["A: useSessionMetaValue"]);
    expect(reads("function A({ by }) { const acts = useActs(); return acts.metaOf(by); }")).toEqual(["A: metaOf"]);
    expect(reads("function words(id, titleOf) { return titleOf(id); }")).toEqual(["words: titleOf"]);
    expect(reads("function A({ id }) { return useSessionMetas().find((m) => m.id === id); }")).toEqual(["A: metas.find"]);
    expect(reads("function A({ metas }) { return new Map(metas.map((m) => [m.id, m])); }")).toEqual(["A: Map(metas)"]);
    expect(reads("function A({ titleOf = storeTitleOf }) { return null; }")).toEqual(["A: storeTitleOf"]);
    expect(reads("function count(ids) { sendWriters.set(ids); }")).toEqual(["count: sendWriters"]);
  });

  it("counts an ask for the function it is in and those inside it, never for the one around it", () => {
    expect(reads("function A({ id }) { useWanted([id]); const open = () => sessionStore.get(id); return open; }")).toEqual([]);
    expect(reads("function A({ id }) { const press = useCallback(() => sessionStore.want([id]), [id]); return useSessionMeta(id); }")).toEqual(["A: useSessionMeta"]);
    expect(reads("function A({ id }) { useWanted([id]); return null; }\nfunction B({ id }) { return useSessionMeta(id); }")).toEqual(["B: useSessionMeta"]);
  });

  it("holds the caller of a part that reads what it is given, in its own file and where it is imported", () => {
    const part = "const rowsOf = (metas) => new Map(metas.map((m) => [m.id, m]));\n";
    expect(reads(`${part}function A() { return rowsOf(useSessionMetas()); }`, "a.tsx#rowsOf")).toEqual(["rowsOf: Map(metas)", "A: rowsOf"]);
    expect(reads('import { rowsOf } from "./b";\nfunction A() { return rowsOf(); }\nfunction B() { useWanted(ids); return rowsOf(); }', "b.ts#rowsOf")).toEqual(["A: rowsOf"]);
    expect(reads('import { rowsOf } from "./c";\nfunction A() { return rowsOf(); }', "b.ts#rowsOf")).toEqual([]);
  });

  it("tells a door by itself: exported, and reading by an id its caller gives", () => {
    expect(reads("export function openIt(id) { return sessionStore.metaOf(id); }")).toEqual(["openIt: metaOf (door)"]);
    expect(reads("export const Row = memo(({ thread }) => useSessionMeta(thread.id));")).toEqual(["Row: useSessionMeta (door)"]);
    expect(reads("export function Row({ id }) { const press = () => sessionStore.get(id); return press; }")).toEqual(["Row.press: get (door)"]);
    // Its own id, or no part of another file: the reason on its line is its own to give.
    expect(reads("export function Row() { const id = useOpen(); return useSessionMeta(id); }")).toEqual(["Row: useSessionMeta"]);
    expect(reads("function openIt(id) { return sessionStore.metaOf(id); }")).toEqual(["openIt: metaOf"]);
    expect(reads("export function openIt(id) { void sessionStore.want([id]); return sessionStore.metaOf(id); }")).toEqual([]);
  });

  it("never takes an ask for a read that has an asking twin", () => {
    expect(reads("function A({ a, b }) { const titleOf = useTitlesOf([a]); return titleOf(a) + storeTitleOf(b); }")).toEqual(["A: storeTitleOf"]);
  });

  it("leaves alone a common word that is no thread's, and a reader the file made itself", () => {
    expect(reads("function A(map, id) { return map.get(id); }")).toEqual([]);
    expect(reads("const titleOf = (task) => task.title;\nfunction A({ task }) { return titleOf(task); }")).toEqual([]);
    expect(reads("type Acts = { metaOf: (id: string) => Meta };")).toEqual([]);
  });
});
