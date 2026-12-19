import { useEffect, useSyncExternalStore, type ComponentType } from "react";
import { WorkspaceGlyphView } from "../../../chrome/WorkspaceGlyph";
import { useTabGroupLogos } from "../../../hooks/useTabGroupLogos";
import { cn } from "../../../lib/cn";
import { projectLogoSrc } from "../../../lib/projectLogos";
import { tabGroupLogoDisplayRevision } from "../../../lib/tabGroups";
import { workspaceStore } from "../../../lib/tcserver/workspaces";
import type { WorkspaceGroup } from "../../identity";
import { projectAppearance, type ProjectTab } from "./appearance";
import { lightTile } from "./projectColours";
import { projectIcon } from "./projectIcon";
import { workspaceLayout } from "./index";

const NONE: readonly string[] = [];
const NONE_ROWS: readonly { id: string }[] = [];
const SIZES = {
  md: { box: "size-5 rounded-[6.5px] p-[3px]", inner: "rounded-[3.5px]" },
  sm: { box: "size-[18px] rounded-[5.5px] p-[3px]", inner: "rounded-[2.5px]" },
};

/** The project's look in the tab being shown, as one string, so a mark draws again only when its own look changes. */
export const projectLook = (group: WorkspaceGroup, tab?: ProjectTab) =>
  JSON.stringify(projectAppearance(group, workspaceLayout.getSnapshot(), tab).glyph);

const copiesOf = (group: WorkspaceGroup, repo: boolean) => repo && group.kind === "code" ? [group.leader, ...group.copies] : NONE_ROWS;
const reachable = (id: string) => !!workspaceStore.linkOfWorkspace(id);
const iconOf = (group: WorkspaceGroup, repo: boolean) =>
  projectIcon(copiesOf(group, repo), workspaceStore.getSnapshot().icons, reachable);

/**
 * A project's one mark inside a workspace: a tile filled with the project's
 * colour, and inside it the project's image (the logo he set, else the
 * repo's own icon) behind a hairline of the surface, else its glyph cut out
 * of the colour. The colour is the area, so projects that share one image
 * still read apart. The box keeps one size either way, so a name beside it
 * never moves. Never a state: it says whose a thing is. `tab` is the tab it
 * is drawn in, whose projects share out the default colours. The glyph is
 * the dark tone on a light colour and the light tone on a dark one.
 */
export function ProjectMark({ group, tab, size = "md", className }: {
  group: WorkspaceGroup;
  tab?: ProjectTab;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const look = JSON.parse(useSyncExternalStore(workspaceLayout.subscribe, () => projectLook(group, tab))) as ReturnType<typeof projectAppearance>["glyph"];
  useTabGroupLogos();
  const repo = !look.mascotName;
  // One arriving image draws its own mark again and no other.
  const icon = useSyncExternalStore(workspaceStore.subscribe, () => iconOf(group, repo).icon);
  const ask = useSyncExternalStore(workspaceStore.subscribe, () => iconOf(group, repo).ask);
  useEffect(() => {
    if (ask) workspaceStore.icon(ask);
  }, [ask]);
  const logo = projectLogoSrc(look.logoPath);
  const image = icon?.dataUrl;
  const dims = SIZES[size];
  return (
    <span
      aria-hidden
      data-project-mark={group.key}
      style={{ backgroundColor: look.color }}
      data-tile={lightTile(look.color) ? "light" : "dark"}
      className={cn("grid shrink-0 place-items-center text-on-dark-tile data-[tile=light]:text-on-light-tile", dims.box, className)}
    >
      <WorkspaceGlyphView
        sources={logo && image ? [logo, image] : logo ? [logo] : image ? [image] : NONE}
        revision={tabGroupLogoDisplayRevision()}
        host={icon?.host ?? null}
        mascot={{ project: group.key, name: look.mascotName, color: "currentColor" }}
        className={cn("size-full shrink-0 [&[data-workspace-logo]]:border [&[data-workspace-logo]]:border-background [&[data-workspace-logo]]:bg-background [&[data-workspace-logo]]:outline-none", dims.inner)}
        mascotClassName="size-full shrink-0"
      />
    </span>
  );
}

const icons = new WeakMap<WorkspaceGroup, WeakMap<object, ComponentType>>();

/**
 * The mark as a menu row's glyph: one component per project and tab, so a menu that draws again keeps it mounted.
 * It takes the menu's 14px glyph slot, so its row's name starts where a row without a mark starts its own.
 */
export function projectMarkIcon(group: WorkspaceGroup, tab?: ProjectTab): ComponentType {
  let byTab = icons.get(group);
  if (!byTab) icons.set(group, byTab = new WeakMap());
  let icon = byTab.get(tab ?? group);
  if (!icon) byTab.set(tab ?? group, icon = () => <ProjectMark group={group} tab={tab} size="sm" className="-mx-0.5" />);
  return icon;
}
