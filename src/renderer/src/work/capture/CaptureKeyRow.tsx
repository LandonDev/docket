import { useEffect, useState, type KeyboardEvent } from "react";
import { Region } from "../../components/bones";
import { BusyLabel, Button } from "../../components/ui/button";
import { acceleratorHint, acceleratorOf, bareKey, keyCaps } from "../../lib/keys";
import { Keys } from "../../surfaces/settings/keys";
import { SettingRow } from "../../surfaces/settings/parts/SettingRow";
import { useSaved } from "../../surfaces/settings/parts/useSaved";

/** What main answers about the capture key (src/main/capture.ts `CaptureKeyState`). */
export interface CaptureKeyState {
  key: string | null;
  defaultKey: string;
  held: boolean;
  error: string | null;
  workOn: boolean;
}

export interface CaptureKeyApi {
  get(): Promise<CaptureKeyState>;
  set(key: string | null): Promise<CaptureKeyState>;
}

/** What the row reads of a key: the one saved and why it is not held. Quick add's and Capture's keys both answer it. */
export type KeyRowState = Pick<CaptureKeyState, "key" | "error">;
export interface KeyRowApi {
  get(): Promise<KeyRowState>;
  set(key: string | null): Promise<KeyRowState>;
}

/** The desktop's capture key, where this window has one (not the /ui page). */
export const captureKeyApi = (): CaptureKeyApi | null => (window as unknown as { api?: { captureKey?: CaptureKeyApi } }).api?.captureKey ?? null;

/**
 * Settings → Shortcuts → From any app → Open quick add (docs/agents/work-capture.md): the key that opens the quick add
 * window over any app, kept by this computer (`<userData>/capture.json`). Pressing the button records the next chord;
 * Escape keeps the key, Delete turns it off. A key another app holds is refused: the one before stays and the row's
 * red line says why.
 */
export function CaptureKeyRow({ api, id = "keys.capture" }: { api: KeyRowApi; id?: string }) {
  const [state, setState] = useState<KeyRowState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [asked, setAsked] = useState(0);
  // His Retry's read is out: the failure stays said, its Retry spinning, until the answer replaces it (R3-O1).
  const [retrying, setRetrying] = useState(false);
  const [recording, setRecording] = useState(false);

  // Until main answers the key is unknown: the button's shape, never "Off". A failed read says why, with Retry.
  useEffect(() => {
    let live = true;
    api.get().then(
      (s) => {
        if (!live) return;
        setState(s);
        setFailed(null);
        setRetrying(false);
      },
      (err: unknown) => {
        if (!live) return;
        setFailed(err instanceof Error ? err.message : String(err));
        setRetrying(false);
      },
    );
    return () => {
      live = false;
    };
  }, [api, asked]);

  const saved = useSaved();
  const save = (key: string | null) => {
    setRecording(false);
    void saved.run(async () => {
      const next = await api.set(key);
      setState(next);
      if (next.error) throw new Error(next.error);
    });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    e.preventDefault();
    if (e.key === "Escape" && bareKey(e)) return setRecording(false);
    if ((e.key === "Backspace" || e.key === "Delete") && bareKey(e)) return save(null);
    const key = acceleratorOf(e.nativeEvent);
    if (key) save(key);
  };

  // Until main answers, the key's button at rest with a sample chord, as its bones: never "Off".
  return (
    <SettingRow
      id={id}
      saved={saved}
      description={recording ? "Escape to keep it, Delete to turn it off" : undefined}
      error={state ? (saved.error ?? (!recording && state.error ? state.error : undefined)) : failed}
    >
      {!state && failed ? (
        <Button
          variant="ghost"
          size="sm"
          disabled={retrying}
          focusableWhenDisabled={retrying}
          className="aria-disabled:opacity-50"
          onClick={() => {
            setRetrying(true);
            setAsked((n) => n + 1);
          }}
        >
          <BusyLabel busy={retrying} label="Retry" />
        </Button>
      ) : (
        <Region loading={!state} label="" bones={<KeyButton data-capture-key="loading" chord="CommandOrControl+Shift+Space" recording={false} />}>
          {state ? <KeyButton chord={state.key} recording={recording} onClick={() => setRecording((r) => !r)} onKeyDown={onKeyDown} onBlur={() => setRecording(false)} /> : null}
        </Region>
      )}
    </SettingRow>
  );
}

/** The capture key's button: the chord in key caps, "Off" with none, "Press the keys" while it records the next. */
function KeyButton({
  chord,
  recording,
  onClick,
  onKeyDown,
  onBlur,
  ...rest
}: {
  chord: string | null;
  recording: boolean;
  onClick?: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLButtonElement>) => void;
  onBlur?: () => void;
  "data-capture-key"?: string;
}) {
  const hint = chord ? acceleratorHint(chord) : "Off";
  return (
    <Button
      {...rest}
      variant="secondary"
      size="sm"
      aria-label={recording ? "Press the keys" : hint}
      aria-pressed={recording}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      className="min-w-28 tabular-nums"
    >
      {/* The chord in the same key caps as every other shortcut on the page. */}
      {recording ? "Press the keys" : chord ? <Keys keys={keyCaps(chordOf(chord))} className="" /> : "Off"}
    </Button>
  );
}

/** An Electron accelerator ("Command+Shift+Space") as a chord `keyCaps` reads ("mod+shift+Space"). */
export function chordOf(accelerator: string): string {
  const names: Record<string, string> = { Command: "mod", CommandOrControl: "mod", Control: "ctrl", Alt: "alt", Option: "alt", Shift: "shift", Super: "Win" };
  return accelerator
    .split("+")
    .map((part) => names[part] ?? part)
    .join("+");
}
