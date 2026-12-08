import { useEffect, useRef, useState } from "react";
import type { UserServer, UserServerRule, UserServers as UserServersAnswer } from "@server/shared/userServers";
import { ChevronDown } from "../../../chrome/icons";
import { PageEmpty, PageRow } from "../../../components/page";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { SELECT_CHEVRON, SELECT_TRIGGER, SELECT_VALUE } from "../../../components/ui/select-trigger";
import { HARNESS_TITLE } from "../../../lib/session";
import { computerInLine } from "../../../lib/settings/computerName";
import { SaveMark } from "../parts/SaveMark";
import { SettingSection } from "../parts/SettingRow";
import { useSaved } from "../parts/useSaved";
import type { Host } from "../parts/hostRpc";
import { SectionRead, lacksMethod, useComputerRead } from "./read";

type Workspace = UserServersAnswer["workspaces"][number];

/** Where a server starts, in the control's words: "Every workspace", "Off", the one workspace's name, or how many. */
export function ruleWords(rule: UserServerRule, workspaces: readonly Workspace[]): string {
  if (rule === "all") return "Every workspace";
  if (rule.length === 0) return "Off";
  if (rule.length === 1) return workspaces.find((w) => w.id === rule[0])?.name ?? "1 workspace";
  return `${rule.length} workspaces`;
}

/** The agent apps whose setup names a server, as the line under its name: "Claude Code and Codex". */
export const appsWords = (apps: UserServer["apps"]): string => apps.map((app) => HARNESS_TITLE[app]).join(" and ");

/** The rule after one workspace's box is ticked or cleared. Clearing one under "Every workspace" names all the others. */
export function ruleWith(rule: UserServerRule, workspaces: readonly Workspace[], id: string, on: boolean): UserServerRule {
  const named = rule === "all" ? workspaces.map((w) => w.id) : rule;
  return workspaces.map((w) => w.id).filter((w) => (w === id ? on : named.includes(w)));
}

/**
 * His own MCP servers on one computer (src/shared/userServers.ts): the stdio servers his agent apps' config names
 * there, each with the apps that name it and the workspaces whose threads start it. Its command line is not shown: an
 * argument can hold a key, and any key that reads may read this. Every thread that loads one runs a copy of its own, so a
 * computer that runs many threads starts a server only where it is used. Asked of that computer over its own link
 * (`userServers.get`, any key; `userServers.set`, a key that manages it). A computer on a Docket from before the
 * method has no section.
 */
export function UserServers({ host, rows }: { host: Host; rows: "here" | "pc" }) {
  const servers = useComputerRead<UserServersAnswer>(host, "userServers.get");
  const manage = host.may("userServers.set", { cap: 1 });
  // A write whose answer never came may have been taken: the computer is read again, now and at every open of its link,
  // until a read started after that write answers; only such a read ends the doubt (a later write's answer does not).
  const [doubt, setDoubt] = useState(0);
  const { set } = servers;
  const link = host.link;
  useEffect(() => {
    if (!doubt || !link) return;
    let live = true;
    const read = (): void =>
      void host.request<UserServersAnswer>("userServers.get").then(
        (answer) => {
          if (!live) return;
          set(answer);
          setDoubt(0);
        },
        () => {},
      );
    read();
    const off = link.onOpen(read);
    return () => {
      live = false;
      off();
    };
  }, [doubt, link, host, set]);
  const onDoubt = (): void => setDoubt((n) => n + 1);
  if (servers.value === undefined && lacksMethod(servers.error)) return null;
  return (
    <SettingSection of={`${rows}.servers`} description="A thread that loads one starts its own copy.">
      <SectionRead read={servers} computer={host.environmentId} rows={[{ description: true }, { description: true }]}>
        {(value) => (
          <>
            {value.servers.length === 0 ? <PageEmpty>None</PageEmpty> : null}
            {value.servers.map((server) => (
              <ServerRow key={server.name} host={host} server={server} workspaces={value.workspaces} onAnswer={servers.set} onDoubt={onDoubt} manage={manage} />
            ))}
          </>
        )}
      </SectionRead>
    </SettingSection>
  );
}

function ServerRow({
  host,
  server,
  workspaces,
  onAnswer,
  onDoubt,
  manage,
}: {
  host: Host;
  server: UserServer;
  workspaces: readonly Workspace[];
  onAnswer: (answer: UserServersAnswer) => void;
  onDoubt: () => void;
  manage: boolean;
}) {
  const saved = useSaved();
  // The menu stays open between ticks, so a second tick can come before the computer answered the first: each tick
  // builds on what the menu shows, every answer is kept as it comes (each is the computer's rule after that write), and
  // only the newest write clears the draft. One that fails shows the last confirmed rule and reads the computer again.
  const [draft, setDraft] = useState<UserServerRule | null>(null);
  const sent = useRef(0);
  const rule = draft ?? server.rule;
  const set = (next: UserServerRule): void => {
    const mine = ++sent.current;
    setDraft(next);
    const settle = (answer?: UserServersAnswer): void => {
      if (answer) onAnswer(answer);
      if (sent.current === mine) setDraft(null);
    };
    void saved.run(() =>
      host.request<UserServersAnswer>("userServers.set", { name: server.name, rule: next }).then(settle, (err: unknown) => {
        settle();
        onDoubt();
        throw err;
      }),
    );
  };
  const words = ruleWords(rule, workspaces);
  return (
    <PageRow data-user-server={server.name} title={server.name} description={appsWords(server.apps)} error={saved.error}>
      {server.missing ? (
        // Its program is a file this computer lacks: no thread here can start it, so there is nothing to choose.
        <span className="text-sm text-muted-foreground">Not on {computerInLine(host.name)}</span>
      ) : manage ? (
        <>
          <SaveMark state={saved.state} />
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<button type="button" data-size="default" aria-label={`Workspaces whose threads start ${server.name}: ${words}`} className={SELECT_TRIGGER} />}
            >
              <span data-slot="select-value" className={SELECT_VALUE}>
                {words}
              </span>
              <ChevronDown aria-hidden className={SELECT_CHEVRON} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuCheckboxItem checked={rule === "all"} onCheckedChange={(on) => set(on ? "all" : [])}>
                  Every workspace
                </DropdownMenuCheckboxItem>
              </DropdownMenuGroup>
              {workspaces.length > 0 ? <DropdownMenuSeparator /> : null}
              <DropdownMenuGroup>
                {workspaces.map((w) => (
                  <DropdownMenuCheckboxItem key={w.id} checked={rule === "all" || rule.includes(w.id)} onCheckedChange={(on) => set(ruleWith(rule, workspaces, w.id, on))}>
                    {w.name}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      ) : (
        <span className="text-sm text-muted-foreground">{words}</span>
      )}
    </PageRow>
  );
}
