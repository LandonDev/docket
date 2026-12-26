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
import { copiesOf, ensureLinkedOn, fetchArgs, probeOf, type CopyProbe } from "../lib/projectHostChoice";
import { sessionStore, useSessionChrome, useSessionMeta } from "../lib/tcserver/store";
import type { ProjectMeta, WorkspaceMeta } from "../lib/tcserver/types";
import { useWorkspaceCatalog } from "../lib/tcserver/workspaces";
import { pickDraftHost, useDraftSeat } from "../lib/workspacePolicy";

/**
 * Where an unsent draft in a repo, or a chat outside every
 * workspace, starts (CLAUDE.md "One project across hosts"): the composer's
 * host button, the host's glyph and name, and a menu of every host, one
 * that cannot take a thread now (its one state, lib/hostState.ts: offline,
 * asleep, reconnecting, signed out) disabled with its state under its name. A chat outside every workspace moves to the picked host's home and
 * stays outside every workspace there. For a project, a host with a copy
 * takes the draft at once; one without asks `project.ensureLinked` first (a
 * dry run when the menu opens, so a host with no checkout is disabled with
 * its note) and the copy is made on pick. Picking retargets this one draft;
 * the next new thread starts where "New threads start on" says
 * (lib/projectHostChoice.ts). A repo no other host has a copy of shows the
 * picker too, the others disabled with the reason (`linkNote`,
 * remote/projectLinks.ts). A job's repo draft names the computer its layout
 * seats it on (`useDraftSeat`), which may not be the one the draft stands on. A sent thread moves through the header's
 * host chip instead.
 *
 * Every composer mounts it; only an unsent draft reads every computer's state, so a sent thread's composer does not
 * render again on each host-facts push or link change (docket-perf.md "Host facts and far computers").
 */
export function DraftHostPicker({ sessionId, onClose }: { sessionId: string; onClose?: () => void }) {
  const session = useSessionChrome(sessionId);
  const meta = useSessionMeta(sessionId);
  const { projects, workspaces } = useWorkspaceCatalog();
  const environments = useEnvironments();
  if (!session || meta || session.blocks.length > 0 || environments.length < 2) return null;
  const { project, workspace } = placeOf(session, projects, workspaces);
  const loose = !session.projectId && !session.workspaceId;
  if (!loose && (!(project || workspace) || workspace?.kind === "work")) return null;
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

  const seat = useDraftSeat(session);
  const { project, workspace } = session ? placeOf(session, projects, workspaces) : {};
  // A chat outside every workspace runs at any host's home: every host takes it.
  const loose = !!session && !session.projectId && !session.workspaceId;
  // A draft at the repo's own folder may have no project of its own: the repo's own one makes the copy.
  const root = workspace && projects.find((p) => !p.archived && p.environmentId === workspace.environmentId && p.workspaceId === workspace.id && p.mode === "local" && p.cwd === workspace.path);
  const args = fetchArgs(project ?? root, workspace);
  const folders = workspace?.linkId ? workspaces.filter((w) => w.linkId === workspace.linkId && w.kind !== "work") : [];
  const copies: Copy[] = [
    ...(project ? copiesOf(projects, project.linkId) : []),
    ...(!project || (seat && !args && project === root) ? folders.map((w) => ({ id: null, environmentId: w.environmentId, workspaceId: w.id, cwd: w.path })) : []),
  ];
  const on = seat?.on ?? session?.environmentId;
  const hosts = environments;
  const away = new Map(states.filter((h) => h.id !== on && !takesWork(h.link)).map((h) => [h.id, hostWords(h, now, clockTime)]));
  // The draft's own computer has the repo, and the one it runs on has it or fetches it at the send.
  const has = (id: string) => loose || id === on || id === session?.environmentId || copies.some((c) => c.environmentId === id);
  const missing = seat?.only ? [] : hosts.filter((h) => !away.has(h.id) && !has(h.id)).map((h) => h.id);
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

  const current = environments.find((e) => e.id === on);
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
    if (environmentId === session?.environmentId) {
      pickDraftHost(sessionId, environmentId);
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
            const held = env.id !== on ? seat?.only : undefined;
            const here = has(env.id);
            const probe = here || held || state ? undefined : (probes.get(env.id) ?? (args ? { state: "checking" as const } : { state: "none" as const, note: project?.linkNote ?? "No copy of this repo" }));
            const disabled = making !== null || !!held || !!state || (!here && probe?.state !== "ready");
            // A computer that cannot take the thread says its state ("Offline since 9:14 AM", "Asleep"), as Move to… does.
            const note = held ?? (state ? (state.detail ?? state.word) : making === env.id ? "Making a copy…" : probe?.state === "none" ? probe.note : !here && probe?.state === "ready" ? "New copy" : null);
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

/** One host's copy: a project's, or with no `id` the repo's own folder. */
type Copy = Pick<ProjectMeta, "environmentId" | "workspaceId" | "cwd"> & { id: string | null };

/** The project and the workspace a draft stands in, on its own host. */
function placeOf(
  { environmentId, projectId, workspaceId }: { environmentId: string; projectId?: string | null; workspaceId?: string | null },
  projects: readonly ProjectMeta[],
  workspaces: readonly WorkspaceMeta[],
) {
  const project = projectId ? projects.find((p) => p.id === projectId && p.environmentId === environmentId) : undefined;
  const id = project?.workspaceId ?? workspaceId;
  return { project, workspace: workspaces.find((w) => w.id === id && w.environmentId === environmentId) };
}

/** Move an unsent draft onto another host's copy of its project. */
export function retargetDraft(sessionId: string, copy: Copy): void {
  pickDraftHost(sessionId, copy.environmentId);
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
