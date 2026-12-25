import { useWorkspaceCatalog } from "../../../lib/tcserver/workspaces";
import { shownProject } from "../project/shown";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { Ask, AskPicture, AskThread } from "@shared/askList";
import { StatusMark, threadStateOf } from "../../../components/ui/status";
import { loadToast } from "../../../components/ui/toaster";
import { isWebMode } from "../../../lib/native";
import { coverFrame, frameCovered } from "../../../lib/paneCover";
import { useSessionMetaValue, useWanted } from "../../../lib/tcserver/store";
import { choose } from "../../../lib/workSwitch";
import { LookPicture } from "../../../surfaces/threads/prototype/LookPicture";
import { threadKey } from "../../navigation/routes";
import type { FramePorts } from "../../ports";
import { ProjectMark } from "../layout/ProjectMark";
import { useResultPlaces } from "../results/places";
import { AsksPage, type AsksActions } from "./AsksPage";
import { onAsksDoor } from "./door";
import type { AskEdit } from "./EditDialog";
import type { AskParts } from "./Rows";
import { asksStore, linkOfHost, stillWrongWords, tellThread } from "./store";

/** A picture a host keeps for an ask, read over that host's link as a look's is. */
function Picture({ picture, alt, small }: { picture: AskPicture; alt: string; small: boolean }) {
  const environmentId = linkOfHost(picture.host)?.environmentId;
  if (!environmentId) return null;
  return <LookPicture environmentId={environmentId} look={{ title: alt, picture: picture.picture, thumb: picture.thumb }} small={small} />;
}

/** The thread's own state, archived by now or not. */
export function ThreadState({ thread }: { thread: AskThread }) {
  useWanted([thread.sessionId]);
  const status = useSessionMetaValue(thread.sessionId, (meta) => meta.status);
  return status ? <StatusMark state={threadStateOf(status)} className="flex" /> : null;
}

const toast = (line: string) => void loadToast().then((say) => say(line));
/** A refused or failed press, in his words. */
const SAID_BY_HOST = /That ask is gone\.|The ask to merge into is gone\.|An ask cannot be merged into itself\.|That could not be saved on this computer\. Nothing changed\./;
const failed = (error: unknown) =>
  toast(/forbidden/i.test(String(error)) ? "Only your own window on this computer can change an ask." : (SAID_BY_HOST.exec(String(error))?.[0] ?? "That did not reach this computer. Try again."));

function Page({ ports, close }: { ports: FramePorts; close: () => void }) {
  const snapshot = useSyncExternalStore(asksStore.subscribe, asksStore.getSnapshot);
  const places = useResultPlaces(ports);
  const { identity } = ports;
  // The workspace in front when the page opened: its asks come first.
  const [front] = useState(() => {
    const route = ports.getRoute();
    return "workspaceKey" in route && typeof route.workspaceKey === "string" ? route.workspaceKey : undefined;
  });
  const { projects } = useWorkspaceCatalog();
  // The host names the row its thread is in: a row under a repo goes by the repo, and by nothing where the repo is the place itself.
  const asks = useMemo(() => {
    const rows = new Map(projects.flatMap((each) => [each.linkId, `${identity.wireHost(each.environmentId)}:${each.id}`].flatMap((id) => (id ? [[id, each] as const] : []))));
    return snapshot.asks.map((ask) => {
      const { place } = ask;
      const row = place?.project && rows.get(place.project.id);
      const name = row && shownProject(identity, row);
      if (!place?.project || !name) return ask;
      return { ...ask, place: { ...place, project: name === identity.groups.get(place.key as never)?.label ? undefined : { ...place.project, name } } };
    });
  }, [snapshot.asks, projects, identity]);
  const parts = useMemo<AskParts>(
    () => ({
      mark(place) {
        const group = identity.groups.get(place.key as never);
        return group ? <ProjectMark group={group} size="sm" /> : null;
      },
      nameOf: (place) => identity.groups.get(place.key as never)?.label ?? place.name,
      picture: (picture, alt, small) => <Picture picture={picture} alt={alt} small={small} />,
      threadState: (thread) => <ThreadState thread={thread} />,
    }),
    [identity],
  );
  const actions: AsksActions = {
    close,
    openThread(thread) {
      const ref = { host: thread.host, sessionId: thread.sessionId };
      const place = places.get(threadKey(ref));
      close();
      if (place) ports.navigate({ version: 2, kind: "thread", thread: ref, workspaceKey: place.workspaceKey });
      else ports.openThread(ref);
    },
    wrong(ask: Ask) {
      void asksStore
        .press({ press: "wrong", id: ask.id })
        .then(() => tellThread(ask.thread, stillWrongWords(ask)))
        .then((told) => {
          if (!told && ask.thread) toast("Reopened. Its thread is out of reach, so it was not told.");
        }, failed);
    },
    async note(ask: Ask, said: string) {
      try {
        await asksStore.press({ press: "note", id: ask.id, said });
        void tellThread(ask.thread, `On “${ask.words}”: ${said}`);
      } catch (error) {
        failed(error);
        throw error;
      }
    },
    proposal(ask: Ask, drop: boolean) {
      void asksStore.press({ press: drop ? "drop" : "keep", id: ask.id }).catch(failed);
    },
    async edit(ask: Ask, edit: AskEdit) {
      try {
        if (edit.remove) return await asksStore.press({ press: "remove", id: ask.id });
        if (edit.words) await asksStore.press({ press: "words", id: ask.id, words: edit.words });
        if (edit.into) await asksStore.press({ press: "join", id: ask.id, into: edit.into });
      } catch (error) {
        failed(error);
        throw error;
      }
    },
  };
  return <AsksPage asks={asks} state={snapshot.state} front={front} parts={parts} actions={actions} mayPress={!isWebMode()} />;
}

// Pages opens this page. It uses the frame's content rows and leaves the pane under it, its drafts and its scroll,
// as they are (asks.css), as Away history does.
export function Asks({ ports }: { ports: FramePorts }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(
    () =>
      onAsksDoor(() => {
        const active = document.activeElement;
        opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
        choose();
        setRoot(anchor.current?.closest<HTMLElement>(".one-window") ?? null);
      }),
    [],
  );
  function close() {
    setRoot(null);
    // Focus goes back to what opened it while that still stands, else to the Pages door.
    const from = opener.current?.isConnected ? opener.current : root?.querySelector<HTMLElement>(".one-pages");
    from?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!root) return;
    root.setAttribute("data-show-asks", "");
    const uncover = frameCovered() ? undefined : coverFrame(close);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.repeat || event.isComposing || event.defaultPrevented) return;
      if (!(event.target instanceof Element && event.target.closest("[data-asks-page]"))) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    // Any other press in the top row goes where it says: the page gives way.
    const other = (event: Event) => {
      if (event.target instanceof Element && event.target.closest(".one-top")) setRoot(null);
    };
    root.addEventListener("keydown", escape, true);
    root.addEventListener("click", other, true);
    return () => {
      root.removeAttribute("data-show-asks");
      uncover?.();
      root.removeEventListener("keydown", escape, true);
      root.removeEventListener("click", other, true);
    };
  }, [root]);
  return (
    <>
      <span ref={anchor} hidden />
      {root && createPortal(<Page ports={ports} close={close} />, root)}
    </>
  );
}
