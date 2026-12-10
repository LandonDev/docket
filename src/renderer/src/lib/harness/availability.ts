import { registry } from "../connection";
import { nameInLine } from "../hostWords";
import type { HarnessId } from "../session";
import { HARNESSES } from "../session";
import { availabilityFromDoctor, probeDoctor } from "../tcserver/catalog";
import { isLiveHarness } from "./registry";

export type HarnessAvailability = Record<HarnessId, boolean>;

/**
 * The server's doctor answers "is the CLI installed" for every harness it
 * runs; we only ever check for the binary, never for a login, so the hint
 * must not blame one.
 */
const CLI: Record<HarnessId, { name: string; install?: string }> = {
  claude: { name: "Claude Code CLI" },
  codex: { name: "Codex CLI" },
  cursor: { name: "Cursor CLI" },
  grok: {
    name: "Grok Build CLI",
    install: "curl -fsSL https://x.ai/cli/install.sh | bash",
  },
  opencode: { name: "OpenCode CLI" },
  pi: { name: "Pi CLI", install: "npm i -g @earendil-works/pi-coding-agent" },
  omp: { name: "omp CLI", install: "curl -fsSL https://omp.sh/install | sh" },
  fx: { name: "fx CLI", install: "curl -fsSL https://fx.sh/setup.sh | bash" },
  muse: { name: "Muse Code CLI", install: "curl -fsSL https://dev.meta.ai/install.sh | sh" },
  antigravity: {
    name: "Antigravity CLI",
    // Google's own (antigravity.google/docs/getting-started): ~/.local/bin/agy; on Windows %LOCALAPPDATA%\agy\bin.
    install: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
  },
};

/** Where an install command differs on Windows, the PowerShell line the maker publishes. */
const WINDOWS_INSTALL: Partial<Record<HarnessId, string>> = {
  antigravity: "irm https://antigravity.google/cli/install.ps1 | iex",
};

const NONE: HarnessAvailability = Object.fromEntries(HARNESSES.map((id) => [id, false])) as HarnessAvailability;

/** Per environment (thread K2): the box has its own CLIs. */
type Probe = { availability: HarnessAvailability; inflight: Promise<HarnessAvailability> | null; probedAt: number };
const probes = new Map<string, Probe>();
const probeOf = (environmentId: string): Probe => {
  let probe = probes.get(environmentId);
  if (!probe) {
    probe = { availability: NONE, inflight: null, probedAt: 0 };
    probes.set(environmentId, probe);
  }
  return probe;
};
/** The window's own machine, the environment a call names none for. */
const here = (): string => registry.primaryEnvironmentId;
let version = 0;
const listeners = new Set<() => void>();

function emit() {
  version += 1;
  for (const listener of listeners) listener();
}

export function subscribeHarnessAvailability(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  return () => {
    listeners.delete(onStoreChange);
  };
}

export function getHarnessAvailabilitySnapshot(): number {
  return version;
}

export function hasProbedHarnessAvailability(environmentId: string = here()): boolean {
  return probeOf(environmentId).probedAt > 0;
}

export function isHarnessAvailable(id: HarnessId, environmentId: string = here()): boolean {
  return probeOf(environmentId).availability[id];
}

/** The shell command that installs a CLI on a computer of this platform (`process.platform`), when there is one to give. */
export function harnessInstallCommand(id: HarnessId, platform?: string): string | undefined {
  return (platform === "win32" ? WINDOWS_INSTALL[id] : undefined) ?? CLI[id].install;
}

/** Why a provider's models cannot be picked, in a person's words: no program's name, no command, no plan.
 *  It names the computer by its own name, never "this host"; the model is named once already, by the
 *  picker beside it. The install line lives on Settings → Providers alone. */
export function harnessUnavailableHint(id: HarnessId, environmentId: string = here()): string {
  const name = registry.environment(environmentId)?.name;
  const lead = isLiveHarness(id) ? "Not installed" : "Not available";
  return name ? `${lead} on ${nameInLine(name)}` : lead;
}

/** One `doctor.get` per host per 30 s answers for every harness; `force` refreshes. */
export function probeHarnessAvailability(
  options?: { force?: boolean; environmentId?: string },
): Promise<void> {
  return readHarnessAvailability(options).then(
    () => undefined,
    () => undefined,
  );
}

/**
 * The probe as a read: the host's answer, or its failure. A failed read is
 * never stamped as probed, so it never stands in as "no CLI installed"; the
 * pickers keep every provider until the host has answered.
 */
export function readHarnessAvailability(
  options?: { force?: boolean; environmentId?: string },
): Promise<HarnessAvailability> {
  const environmentId = options?.environmentId ?? here();
  const probe = probeOf(environmentId);
  if (probe.inflight) return probe.inflight;
  const inflight = probeDoctor(environmentId, options)
    .then((doctor) => {
      const found = availabilityFromDoctor(doctor);
      const next = { ...probe.availability };
      for (const id of HARNESSES) next[id] = isLiveHarness(id) && found[id];
      probe.availability = next;
      probe.probedAt = Date.now();
      return next;
    })
    .finally(() => {
      probe.inflight = null;
      // After the stamp, so a reader of hasProbedHarnessAvailability sees the answer and the stamp together.
      emit();
    });
  probe.inflight = inflight;
  return inflight;
}

/** An environment was forgotten: its probe goes with it. */
export function dropHarnessAvailability(environmentId: string): void {
  if (probes.delete(environmentId)) emit();
}
