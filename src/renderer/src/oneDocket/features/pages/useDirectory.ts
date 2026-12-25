import { prefersBeside } from "./beside";
import { useMemo, useState } from "react";
import { useInHisOrder } from "../../../lib/hostFacts";
import { useEnvironments, useEnvironmentStatuses } from "../../../lib/connection";
import { loadArchivedProjects } from "../../../lib/recents";
import { useWorkspaceCatalog, workspaceStore } from "../../../lib/tcserver/workspaces";
import { sessionStore } from "../../../lib/tcserver/store";
import { choose, useWorkHosts, workSwitch } from "../../../lib/workSwitch";
import { openWorkSearch } from "../../../lib/workSearchPort";
import { markAllSeen } from "../../../lib/sessionSeen";
import { threadsToMarkRead } from "../../../lib/markRead";
import { rightPanel, usePanelRoom, usePanelReach, useShownThread } from "../../../lib/rightPanel";
import { useProject, visitWorkspace } from "../../../stores/project";
import { shell } from "../../../stores/shell";
import { ownerTab, type CodeKey, type MemberRef, type WorkspaceKey } from "../../identity";
import { consumeCoveredCommand } from "../../../lib/paneCover";
import type { FramePorts, RailActions } from "../../ports";
import { openAwayHistory, useAwayHistoryMounted } from "../awayHistory/door";
import { openResources } from "../resources/place";
import { openAllChats, useAllChatsMounted } from "../footer/door";
import { openModelTests, useModelTestsMounted } from "../modelTests/door";
import { openAsks, useAsksMounted } from "../asks/door";
import { openReviews, useReviewsMounted } from "../reviews/door";
import { openYourWays, useYourWaysMounted } from "../../../lib/yourWaysPort";
import { directory, projectPages, yourWays, type Group, type Item } from "./directory";
import { inWorkspaceOrder } from "../../frame/rows";
import { projectChoices } from "./project";
import { useRepoPage, terminalTarget } from "../doors/useRepoPage";
import { plainPlace } from "./FolderRepos";
import { checkoutFor, threadCheckout, type Checkout } from "./RepoChanges";

async function showRelease(rail?: RailActions) {
  const { BUNDLED_RELEASE } = await import("../../../lib/bundledRelease");
  rail?.onOpenWhatsNew?.(BUNDLED_RELEASE.version, BUNDLED_RELEASE.notes);
}

export function useDirectory(ports: FramePorts) {
  const route = ports.getRoute();
  const { identity } = ports;
  const native = useWorkspaceCatalog();
  const statuses = useEnvironmentStatuses();
  const order = useInHisOrder(useEnvironments());
  const hosts = useWorkHosts();
  const cwd = useProject((s) => s.projectCwd);
  const owner = useProject((s) => s.selectedWorkspace);
  const visit = visitWorkspace(cwd, owner, native);
  const target = route.kind === "thread" ? route.target : undefined;
  const recents = useProject((s) => s.recents);
  const archived = useMemo(() => new Set(loadArchivedProjects().map((row) => row.path)), [recents, native]);
  const member = ports.member ?? (visit ? { host: visit.environmentId, workspaceId: visit.id } : undefined);
  const { current, jobs: available, job } = projectChoices(identity, route, member, hosts, archived,
    env => statuses.get(env)?.transport === "unauthorized");
  const jobs = inWorkspaceOrder(ports.workspaceOrder ?? [], available, choice => choice.key);
  function belongs(key: WorkspaceKey, ref: MemberRef, from?: MemberRef | null) {
    return ownerTab(identity, ref, from)?.key === key;
  }
  const session = route.kind === "thread" ? route.thread.sessionId : "";
  const room = usePanelRoom(session);
  const panel = usePanelReach(session);
  const child = useShownThread(session);
  const repoPage = useRepoPage(ports, route);
  const [review, setReview] = useState<{ key: CodeKey; checkout?: Checkout; owner: string } | null>(null);
  const beside = !!session && room && !child && (!job?.tab.job || prefersBeside(job.tab.job.key));
  const repo = review && identity.groups.get(review.key);
  const changes = review && repo?.kind === "code" && review.owner === JSON.stringify(route)
    ? { repo, checkout: review.checkout, close: () => setReview(null), beside, returnToThread: !!session }
    : undefined;
  const groups: Group[] = [];
  // Your ways opens on the workspace in front, so it is listed with that workspace's pages; with none, among Docket's.
  const ways = useYourWaysMounted();
  // Each page mounts after Pages has drawn, and the compiled build reads a plain call once: Pages listens for each.
  const reviewsPage = useReviewsMounted();
  if (current) groups.push({ name: current.name, items: [...projectPages(current.tab, undefined, reviewsPage), ...(ways ? [yourWays] : [])] });
  const allChats = useAllChatsMounted();
  const away = useAwayHistoryMounted();
  const asks = useAsksMounted();
  const models = useModelTestsMounted();
  groups.push(...directory(hosts.size > 0, undefined, away, allChats, ways && !current, asks, models));

  function unavailable(item: Item) {
    if (item.to !== "terminal") return;
    const code = item.repo && identity.groups.get(item.repo);
    if (!code || code.kind !== "code" || !ports.rail?.onOpenTerminal || !terminalTarget(code)) {
      return "Terminal needs a local copy of this repo.";
    }
  }

  function open(item: Item) {
    const to = item.to;
    if (typeof to !== "string") return ports.navigate(to);
    // Pages opens the sheet itself, for the job whose pages it lists.
    if (to === "reviewProjects") return;
    if (to === "read") {
      const { ids, at } = threadsToMarkRead(sessionStore.metas(), workspaceStore.getSnapshot(), null);
      markAllSeen(ids, at);
      return;
    }
    if (to === "whatsNew") return void showRelease(ports.rail);
    if (to === "resources") return void (current && openResources(ports, current.tab.key));
    if (to === "awayHistory") return openAwayHistory();
    if (to === "allChats") return openAllChats();
    if (to === "asks") return openAsks();
    if (to === "reviews") return current && openReviews(current.tab.key);
    if (to === "yourWays") return openYourWays(current?.tab.key ?? null);
    if (to === "modelTests") return openModelTests();
    if (to === "changes" || to === "files" || to === "goToFile" || to === "terminal" || to === "plan") {
      const code = item.repo && identity.groups.get(item.repo);
      if (!code || code.kind !== "code") return;
      const privateCopy = session && threadCheckout(code, session);
      if (privateCopy) {
        if (to !== "changes") return repoPage.open(to, code, privateCopy);
        setReview({ key: code.key, checkout: privateCopy, owner: JSON.stringify(route) });
        return;
      }
      const active = target && code.copies.find(w => w.id === target.workspaceId && identity.wireHost(w.environmentId) === target.host);
      const project = active && target?.projectId && native.projects.find(p => !p.archived && p.id === target.projectId &&
        p.workspaceId === active.id && p.environmentId === active.environmentId);
      const checkout = checkoutFor(code, active && {
        environmentId: active.environmentId, workspaceId: active.id, cwd: project ? project.cwd : active.path,
      }, order);
      if (to !== "changes") return repoPage.open(to, code, checkout);
      if (session && active && (active.git || (project && !(checkout && plainPlace(checkout)))) && panel && beside &&
          rightPanel.focused() === session && rightPanel.reaches(session)) {
        choose();
        consumeCoveredCommand("toggle_panel");
        rightPanel.show("changes", session);
      } else {
        setReview({ key: code.key, checkout, owner: JSON.stringify(route) });
      }
      return;
    }
    if ((to === "workSearch" || to === "connections") && !workSwitch.anyOn()) return;
    choose();
    consumeCoveredCommand(to === "workSearch" ? "search_work" : "open_settings");
    if (to === "workSearch") return openWorkSearch();
    if (to === "connections") return shell.openSettings("connections");
    if (to === "load") return shell.openComputers("overview");
    (ports.rail?.onOpenAccountsPage ?? shell.openAccountsPage)(to);
  }
  function returnTo(environmentId: string, sessionId: string) {
    ports.openThread({ host: identity.wireHost(environmentId), sessionId });
  }
  return { current, jobs, job, groups, route, open, unavailable, changes, repoPage: repoPage.dialog, belongs, returnTo };
}
