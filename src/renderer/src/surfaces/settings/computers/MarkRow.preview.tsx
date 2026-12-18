import { useEffect } from "react";
import { CustomizeGroupDialog } from "../../../chrome/CustomizeGroupDialog";
import { HostMarkGlyph } from "../../../chrome/HostGlyph";
import { registry } from "../../../lib/connection";
import { takeMarks } from "../../../lib/hostFacts";
import { hostMarkLook } from "../../../lib/hostMarks";
import { HostGlyph } from "../../../chrome/HostGlyph";
import { AgentRowView } from "../../threads/fleet/AgentRow";
import { FLEET_ROWS, fixtureMeta, fixtureStatus } from "../../threads/fleet/fleetFixture";

/** His computers, as the owner runs them: the box, three Macs, a gaming PC and a Purdue PC. */
const HOSTS = [
  { id: "env_box", name: "The box", platform: "linux" },
  { id: "env_mbp14", name: "MacBook Pro 14", platform: "darwin" },
  { id: "env_mbp16", name: "MacBook Pro 16", platform: "darwin" },
  { id: "env_mini", name: "Mac mini", platform: "darwin" },
  { id: "env_gaming", name: "GamingPC", platform: "win32" },
  { id: "env_purdue", name: "PURDUE-LT", platform: "win32" },
] as const;

/** Three picked marks; the rest show their defaults. */
const MARKS = { env_mbp14: { color: 1, symbol: "ghost" }, env_mini: { color: 4, symbol: "cat" }, env_gaming: { color: 5, symbol: "invader" } };

function useHosts(): void {
  useEffect(() => {
    for (const h of HOSTS) registry.add({ id: h.id, name: h.name, routes: [], credentialRef: null, platform: h.platform }, { paused: true });
    takeMarks("env_box", MARKS);
    return () => {
      for (const h of HOSTS) registry.remove(h.id);
    };
  }, []);
}

/** Every computer's mark at the rail's size and the page's, by name. */
export function MarksListPreview() {
  return (
    <div className="flex flex-col gap-2 p-4 text-[13px]">
      {HOSTS.map((h) => {
        const mark = hostMarkLook(h.id, MARKS[h.id as keyof typeof MARKS]);
        const kind = h.platform === "darwin" ? "mac" : h.platform === "win32" ? "pc" : "server";
        return (
          <div key={h.id} className="flex items-center gap-2">
            <HostMarkGlyph mark={mark} kind={kind} environmentId={h.id} />
            <HostMarkGlyph mark={mark} kind={kind} environmentId={h.id} className="size-4" />
            <span>{h.name}</span>
          </div>
        );
      })}
    </div>
  );
}

/** The Colour and symbol dialog for the Mac mini. */
export function MarkDialogPreview() {
  const mark = hostMarkLook("env_mini", MARKS.env_mini);
  return (
    <CustomizeGroupDialog
      environmentId="env_box"
      groupId="env_mini"
      label="Mac mini"
      showName={false}
      colorIndex={mark.colorIndex}
      customColor={mark.customColor}
      currentColor={mark.color ?? ""}
      logoPath={null}
      logoProject={null}
      mascotName={mark.symbol}
      mascotProject="env_mini"
      plainSymbol={{ label: "Its own icon", icon: <HostMarkGlyph mark={{ ...mark, color: null, symbol: null }} kind="mac" environmentId="env_mini" className="size-3.5" /> }}
      onSave={() => {}}
      onClose={() => {}}
    />
  );
}

/** Agents rows on six computers: the real rows, each glyph its computer's mark. */
export function AgentRowsMarksPreview() {
  useHosts();
  const titles = ["Sync the harness config", "Build the release", "Profile the rail", "Phone layout at large text", "Fix the Windows installer", "Purdue mail rules"];
  return (
    <div className="flex w-[420px] flex-col">
      {HOSTS.map((h, i) => {
        const base = FLEET_ROWS[i % FLEET_ROWS.length].meta;
        const meta = fixtureMeta(`mark-${h.id}`, { ...base, id: `mark-${h.id}`, environmentId: h.id, title: titles[i] });
        return (
          <AgentRowView
            key={h.id}
            meta={meta}
            status={fixtureStatus(meta)}
            heading={null}
            hostGlyph={(id) => <HostGlyph environmentId={id} className="shrink-0" />}
            onOpen={() => {}}
          />
        );
      })}
    </div>
  );
}
