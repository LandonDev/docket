import type { ComponentType } from "react";
import { useEnvironments } from "../lib/connection/status";
import { hostKind, useHostPlatform, type HostKind } from "../lib/hostPlatform";
import { Tip } from "../components/tip";
import { useHostLabel } from "../lib/hostState";
import { useHostMark, type HostMarkLook } from "../lib/hostMarks";
import { CloudServer, Desktop, Laptop } from "./icons";
import { ProjectMascot } from "./ProjectMascot";

export const HOST_ICON: Record<HostKind, typeof Laptop> = { mac: Laptop, pc: Desktop, server: CloudServer };

/**
 * A computer's symbol in its colour (lib/hostMarks.ts): the mascot he picked, else its platform's icon. The one
 * drawing of a computer's mark: `HostGlyph` on a thread's rows, and the Computers place's rows and pickers beside its
 * name. Colour never stands alone: the symbol tells the computers apart without it. `size-3` by default.
 */
export function HostMarkGlyph({ mark, kind, environmentId, className = "size-3" }: { mark: HostMarkLook; kind: HostKind; environmentId: string; className?: string }) {
  const style = mark.color ? { color: mark.color } : undefined;
  if (mark.symbol) return <ProjectMascot project={environmentId} name={mark.symbol} color={mark.color ?? undefined} className={`shrink-0 ${className}`} />;
  const Icon = HOST_ICON[kind];
  return <Icon aria-hidden className={`shrink-0 ${className}`} style={style} />;
}

/** A computer's mark by its link or environment id, beside its name where the name is said already (a Computers
 *  row, a picker's item): no tooltip, no label. */
export function HostMarkIcon({ environmentId, kind, className }: { environmentId: string; kind: HostKind; className?: string }) {
  // One per row, as HostGlyph: out of the compiler's memo output.
  "use no memo";
  const mark = useHostMark(environmentId);
  return <HostMarkGlyph mark={mark} kind={kind} environmentId={environmentId} className={className} />;
}

/**
 * Which host a thread or agent lives on: its mark (`HostMarkGlyph`), the symbol and colour he gave the computer on
 * its page in the Computers place, else a laptop for a Mac, a desktop for a Windows PC, a server for anything else in
 * the computer's default colour; 12 px, on hover the host's name, or its state as a sentence when it is not simply
 * online ("Mac mini is asleep", lib/hostState.ts `hostLabel`). Drawn only when the window knows two or more hosts;
 * with one there is nothing to tell apart. `bare` drops its own tooltip, for a glyph inside a control whose tooltip
 * names the host (a header chip).
 */
export function HostGlyph({
  environmentId,
  title,
  bare = false,
  className = "",
}: {
  environmentId: string | null | undefined;
  /** Replaces the host's name on hover (a row that says its host is offline). */
  title?: string;
  bare?: boolean;
  className?: string;
}) {
  // One glyph per row, in the first paint: out of the compiler's memo output, which outweighed it.
  "use no memo";
  const environments = useEnvironments();
  const platform = useHostPlatform(environmentId ?? undefined);
  const said = useHostLabel(environments.length < 2 ? null : environmentId);
  const mark = useHostMark(environmentId);
  if (!environmentId || environments.length < 2) return null;
  const kind = hostKind(platform);
  const label = title ?? said ?? environments.find((e) => e.id === environmentId)?.name ?? environmentId;
  const glyph = (
    <span
      role="img"
      aria-label={label}
      data-host-glyph={environmentId}
      data-host-kind={kind}
      className={`inline-flex shrink-0 text-muted-foreground ${className}`}
    >
      <HostMarkGlyph mark={mark} kind={kind} environmentId={environmentId} />
    </span>
  );
  return bare ? glyph : <Tip label={label}>{glyph}</Tip>;
}

const menuIcons = new Map<string, ComponentType<{ strokeWidth?: number }>>();

/** A computer's mark as a menu row's 14px glyph (menuRows.tsx `MenuIcon`): Move to, Open on, Copy to, a Host filter.
 *  One component per computer for the window's life, so a menu's rows keep their glyphs across renders. */
export function hostMarkMenuIcon(environmentId: string): ComponentType<{ strokeWidth?: number }> {
  let icon = menuIcons.get(environmentId);
  if (!icon) {
    const Mark = () => {
      "use no memo";
      const platform = useHostPlatform(environmentId);
      return <HostMarkIcon environmentId={environmentId} kind={hostKind(platform)} className="size-3.5" />;
    };
    Mark.displayName = "HostMark";
    menuIcons.set(environmentId, (icon = Mark));
  }
  return icon;
}
