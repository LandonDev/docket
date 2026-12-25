import { useEffect, useSyncExternalStore, type ComponentType } from "react";
import { Folder } from "../../../chrome/icons";
import { WorkspaceGlyphView } from "../../../chrome/WorkspaceGlyph";
import { useTabGroupLogos } from "../../../hooks/useTabGroupLogos";
import { cn } from "../../../lib/cn";
import { projectLogoSrc } from "../../../lib/projectLogos";
import { tabGroupLogoDisplayRevision } from "../../../lib/tabGroups";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import type { WorkspaceGroup } from "../../identity";
import { projectAppearance } from "./appearance";
import { projectIcon } from "./projectIcon";
import { workspaceLayout } from "./index";

const NONE: readonly string[] = [];
const NONE_ROWS: readonly { id: string }[] = [];
// The box each size has always held; the glyph sits centred in it.
const SIZES = {
  md: { box: "size-5", glyph: "size-4 shrink-0" },
  sm: { box: "size-[18px]", glyph: "size-3.5 shrink-0" },
};

/** The project's logo and mascot as one string, so a mark draws again only when its own look changes. */
export const projectLook = (group: WorkspaceGroup) => {
  const { logoPath, mascotName } = projectAppearance(group, workspaceLayout.getSnapshot()).glyph;
  return JSON.stringify({ logoPath, mascotName });
};

const copiesOf = (group: WorkspaceGroup, repo: boolean) => repo && group.kind === "code" ? [group.leader, ...group.copies] : NONE_ROWS;
// A repo's copies come with the catalog, their images apart from it.
const onIcons = (listener: () => void) => {
  const offs = [workspaceStore.subscribe(listener), workspaceStore.subscribeIcons(listener)];
  return () => offs.forEach((off) => off());
};
const reachable = (id: string) => !!workspaceStore.linkOfWorkspace(id);
const iconOf = (group: WorkspaceGroup, repo: boolean) =>
  projectIcon(copiesOf(group, repo), workspaceStore.getSnapshot().icons, reachable);

/**
 * A project's one mark inside a workspace, with no colour of its own: the
 * logo he set, else the mascot he picked, else the repo's own image, else
 * its host's mark, else a folder, which also stands in when an image fails
 * to load. `repoImage` draws the repo's own mark whatever he picked (the
 * choice in Customize that brings it back). A job draws its mascot. Glyphs take the
 * text colour around them. The box keeps one size whatever it holds, so a
 * name beside it never moves. Never a state: it says whose a thing is.
 */
export function ProjectMark({ group, size = "md", repoImage = false, className }: {
  group: WorkspaceGroup;
  repoImage?: boolean;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const look = JSON.parse(useSyncExternalStore(workspaceLayout.subscribe, () => projectLook(group))) as { logoPath: string | null; mascotName: string | null };
  useTabGroupLogos();
  const repo = repoImage || !look.mascotName;
  // One arriving image draws its own mark again and no other.
  const icon = useSyncExternalStore(onIcons, () => iconOf(group, repo).icon);
  const ask = useSyncExternalStore(onIcons, () => iconOf(group, repo).ask);
  useEffect(() => {
    if (ask) workspaceStore.icon(ask);
  }, [ask]);
  const logo = repoImage ? null : projectLogoSrc(look.logoPath);
  const image = icon?.dataUrl;
  const dims = SIZES[size];
  return (
    <span aria-hidden data-project-mark={group.key} className={cn("grid shrink-0 place-items-center", dims.box, className)}>
      <WorkspaceGlyphView
        sources={logo && image ? [logo, image] : logo ? [logo] : image ? [image] : NONE}
        revision={tabGroupLogoDisplayRevision()}
        host={icon?.host ?? null}
        mascot={{ project: group.key, name: repo ? null : look.mascotName, color: "" }}
        fallback={repo && group.kind === "code" ? <Folder className={cn(dims.glyph, "text-muted-foreground")} /> : undefined}
        className={dims.glyph}
      />
    </span>
  );
}

const icons = new WeakMap<WorkspaceGroup, ComponentType>();

/**
 * The mark as a menu row's glyph: one component per project, so a menu that draws again keeps it mounted.
 * It takes the menu's 14px glyph slot, so its row's name starts where a row without a mark starts its own.
 */
export function projectMarkIcon(group: WorkspaceGroup): ComponentType {
  let icon = icons.get(group);
  if (!icon) icons.set(group, icon = () => <ProjectMark group={group} size="sm" className="-mx-0.5" />);
  return icon;
}
