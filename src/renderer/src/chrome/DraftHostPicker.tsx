import { useEffect, useState } from "react";
import { Button } from "../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "../components/ui/lazy-menus";
import { Spinner } from "../components/ui/spinner";
import { ChevronDown } from "./icons";
import { ROW_CONTROL } from "./composerRow";
import { cn } from "../lib/cn";
import { HostGlyph } from "./HostGlyph";
import { useEnvironments } from "../lib/connection/status";
import { hostWords, takesWork } from "@shared/hostState";
import { useHostStates } from "../lib/hostState";
import { clockTime } from "../lib/duration";
import { copiesOf, ensureLinkedArgs, ensureLinkedOn, probeOf, type CopyProbe } from "../lib/projectHostChoice";
import { sessionStore, useSessionChrome, useSessionMeta } from "../lib/tcserver/store";
import type { ProjectMeta } from "../lib/tcserver/types";
import { useWorkspaceCatalog } from "../lib/tcserver/workspaces";

/**
 * Where an unsent draft of a linked project, or a chat outside every
 * workspace, starts (CLAUDE.md "One project across hosts"): the composer's
 * host button, the host's glyph and name, and a menu of every host, one
 * that cannot take a thread now (its one state, lib/hostState.ts: offline,
 * asleep, reconnecting, signed out) disabled with its state under its name. A chat outside every workspace moves to the picked host's home and
 * stays outside every workspace there. For a project, a host with a copy
 * takes the draft at once; one without asks `project.ensureLinked` first (a
 * dry run when the menu opens, so a host with no checkout is disabled with
 * its note) and the copy is made on pick. Picking retargets this one draft;
 * the next new thread starts where "New threads start on" says
 * (lib/projectHostChoice.ts). A project the linker could not copy
 * (`linkNote`, remote/projectLinks.ts) shows the picker too, the other hosts
 * disabled with that reason. A sent thread moves through the header's host
 * chip instead.
 *
 * Every composer mounts it; only an unsent draft reads every computer's state, so a sent thread's composer does not
 * render again on each host-facts push or link change (docket-perf.md "Host facts and far computers").
 */
export function DraftHostPicker({ sessionId, onClose }: { sessionId: string; onClose?: () => void }) {
  const session = useSessionChrome(sessionId);
  const meta = useSessionMeta(sessionId);
  const { projects } = useWorkspaceCatalog();
  const environments = useEnvironments();
  if (!session || meta || session.blocks.length > 0 || environments.length < 2) return null;
  const project = session.projectId ? projects.find((p) => p.id === session.projectId && p.environmentId === session.environmentId) : undefined;
  const loose = !session.projectId && !session.workspaceId;
  if (!loose && !(project?.linkId || project?.linkNote)) return null;
  if (!environments.some((e) => e.id === session.environmentId)) return null;
  return <Picker sessionId={sessionId} onClose={onClose} />;
}

function Picker({ sessionId, onClose }: { sessionId: string; onClose?: () => void }) {
  const session = useSessionChrome(sessionId);
  const { projects, workspaces } = useWorkspaceCatalog();
  const environments = useEnvironments();
  const states = useHostStates();
  // A retry's seconds are the line over the composer's to count; the menu says since when, which holds still.
  const [now] = useState(Date.now);
  const [open, setOpen] = useState(false);
  const [probes, setProbes] = useState<ReadonlyMap<string, CopyProbe>>(new Map());
  const [making, setMaking] = useState<string | null>(null);

  const project = session?.projectId ? projects.find((p) => p.id === session.projectId && p.environmentId === session.environmentId) : undefined;
  // A chat outside every workspace runs at any host's home: every host takes it.
  const loose = !!session && !session.projectId && !session.workspaceId;
  const copies = project?.linkId ? copiesOf(projects, project.linkId) : project ? [project] : [];
  const args = project ? ensureLinkedArgs(project, workspaces.find((w) => w.id === project.workspaceId && w.environmentId === project.environmentId)) : null;
  const hosts = environments;
  const away = new Map(states.filter((h) => h.id !== session?.environmentId && !takesWork(h.link)).map((h) => [h.id, hostWords(h, now, clockTime)]));
  const missing = loose ? [] : hosts.filter((h) => !away.has(h.id) && !copies.some((c) => c.environmentId === h.id)).map((h) => h.id);
  const missingKey = missing.join(",");

  // Each host without a copy is asked once per opening whether it can take one.
  useEffect(() => {
    if (!open || !args || missing.length === 0) return;
    let live = true;
    setProbes(new Map(missing.map((id) => [id, { state: "checking" } as const])));
    for (const id of missing) {
      ensureLinkedOn(id, args, true).then(
        (result) => live && setProbes((prev) => new Map(prev).set(id, probeOf(result))),
        (err: unknown) => live && setProbes((prev) => new Map(prev).set(id, { state: "none", note: errorLine(err) })),
      );
    }
    return () => {
      live = false;
    };
    // `args` and `missing` are rebuilt every render; the key and the open flag are what change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, missingKey, args?.projectLinkId]);

  const current = environments.find((e) => e.id === session?.environmentId);
  if (!current) return null;

  const pick = async (environmentId: string) => {
    if (environmentId === current.id) {
      setOpen(false);
      return;
    }
    if (loose) {
      retargetLooseDraft(sessionId, environmentId);
      setOpen(false);
      return;
    }
    const copy = copies.find((c) => c.environmentId === environmentId);
    if (copy) {
      retargetDraft(sessionId, copy);
      setOpen(false);
      return;
    }
    if (!args) return;
    setMaking(environmentId);
    try {
      const result = await ensureLinkedOn(environmentId, args);
      if (!result.project) {
        setProbes((prev) => new Map(prev).set(environmentId, probeOf(result)));
        return;
      }
      retargetDraft(sessionId, result.project);
      setOpen(false);
    } catch (err) {
      setProbes((prev) => new Map(prev).set(environmentId, { state: "none", note: errorLine(err) }));
    } finally {
      setMaking(null);
    }
  };

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        // A copy being made holds the menu open until it lands.
        if (!next && making) return;
        setOpen(next);
        if (!next) onClose?.();
      }}
    >
      <DropdownMenuTrigger
        data-draft-host-picker={current.id}
        aria-label={`Start on ${current.name}`}
        render={<Button variant="ghost" size="xs" className={cn("min-w-0", ROW_CONTROL)} />}
      >
        <HostGlyph environmentId={current.id} />
        {/* Under a 24rem draft row the name gives way to the glyph (its name is the trigger's), so the folder keeps its word. */}
        <span data-draft-host-name className="max-w-32 truncate @max-[24rem]/draft-row:hidden group-has-[[data-place]]/draft-row:@max-[44rem]/draft-row:hidden">{current.name}</span>
        <ChevronDown aria-hidden className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" finalFocus={onClose ? false : undefined} className="w-64" aria-label="Start this thread on">
        <DropdownMenuRadioGroup value={current.id}>
          {hosts.map((env) => {
            const state = away.get(env.id);
            const has = loose || copies.some((c) => c.environmentId === env.id);
            const probe = has || state ? undefined : (probes.get(env.id) ?? (args ? { state: "checking" as const } : { state: "none" as const, note: project?.linkNote ?? "Not linked yet" }));
            const disabled = making !== null || !!state || (!has && probe?.state !== "ready");
            // A computer that cannot take the thread says its state ("Offline since 9:14 AM", "Asleep"), as Move to… does.
            const note = state ? (state.detail ?? state.word) : making === env.id ? "Making a copy…" : probe?.state === "none" ? probe.note : !has && probe?.state === "ready" ? "New copy" : null;
            return (
              <DropdownMenuRadioItem
                key={env.id}
                value={env.id}
                disabled={disabled}
                {...(state ? { "data-host-away": "" } : {})}
                closeOnClick={false}
                data-draft-host-option={env.id}
                onClick={() => void pick(env.id)}
                className="items-start py-1.5"
              >
                <HostGlyph environmentId={env.id} className="mt-0.5" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate">{env.name}</span>
                  {note ? (
                    <span className="whitespace-normal text-xs text-muted-foreground" data-draft-host-note>
                      {note}
                    </span>
                  ) : null}
                </span>
                {making === env.id || probe?.state === "checking" ? <Spinner className="mt-0.5 size-3.5" /> : null}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Move an unsent draft onto another host's copy of its project. */
export function retargetDraft(sessionId: string, copy: Pick<ProjectMeta, "id" | "environmentId" | "workspaceId" | "cwd">): void {
  sessionStore.mutate((prev) =>
    prev.map((s) =>
      s.id === sessionId
        ? {
            ...s,
            environmentId: copy.environmentId,
            projectId: copy.id,
            workspaceId: copy.workspaceId,
            cwd: copy.cwd,
            branch: undefined,
            worktreeCwd: undefined,
          }
        : s,
    ),
  );
}

/** An unsent chat outside every workspace onto `environmentId`: that host's
 *  home, still outside every workspace, so its first send creates it with no
 *  workspace there (`session.create { workspaceId: null }`). */
export function retargetLooseDraft(sessionId: string, environmentId: string): void {
  sessionStore.mutate((prev) =>
    prev.map((s) =>
      s.id === sessionId
        ? { ...s, environmentId, projectId: null, workspaceId: null, cwd: "~", branch: undefined, worktreeCwd: undefined }
        : s,
    ),
  );
}

function errorLine(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/^\w+: /, "");
}
