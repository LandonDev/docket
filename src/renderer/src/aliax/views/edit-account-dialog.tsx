import { dialogErrorWords } from "@renderer/lib/dialogErrorWords";
import { useEffect, useState } from "react";
import type { ProfileView, ServiceId } from "aliax-core/shared/types";
import { Dialog } from "@renderer/components/ui/dialog";
import { Input } from "@renderer/components/ui/input";
import { DialogFooter, ErrorLine } from "@renderer/chrome/ConfirmDialog";
import { Field, FieldRow } from "@renderer/chrome/DialogField";
import { ModalBody, ModalPanel } from "@renderer/chrome/Modal";
import { ToggleGroup, ToggleGroupItem } from "@renderer/components/ui/toggle-group";
import { ACCOUNT_COLORS, DEFAULT_COLOR } from "@aliax/lib/accounts";

/**
 * An account's nickname and colour; the colour is the row's identity dot. A row this Mac's vault keeps saves through
 * Aliax; a Google account, kept on the computer agy signed it in on, saves there (`save`, GoogleSection).
 */
export function EditAccountDialog({
  open,
  onOpenChange,
  serviceId,
  profile,
  onSaved,
  save: saveTo,
  subtitle,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  serviceId: ServiceId;
  profile: ProfileView;
  onSaved: () => void;
  /** Where the edit is kept, when not this Mac's vault. */
  save?: (edit: { nickname: string; color: string }) => Promise<unknown>;
  /** The line under the title, when the email or row name is not the one to show. */
  subtitle?: string;
}) {
  const [nickname, setNickname] = useState(profile.nickname ?? "");
  const [color, setColor] = useState(profile.color ?? DEFAULT_COLOR);

  useEffect(() => {
    if (!open) return;
    setNickname(profile.nickname ?? "");
    setColor(profile.color ?? DEFAULT_COLOR);
  }, [open, profile.nickname, profile.color]);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One save at a time: Enter and a click together write once, and a failure is said.
  const save = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      if (saveTo) await saveTo({ nickname, color });
      else await window.aliax.updateProfile(serviceId, profile.name, { nickname, color });
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setError(dialogErrorWords(err));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next || !pending) && onOpenChange(next)}>
      {/* The row hides the email once a nickname exists; the subtitle is where it lives. */}
      <ModalPanel title="Edit account" description={subtitle ?? profile.email ?? profile.name} size="sm" busy={pending}>
        <ModalBody>
          <Field label="Nickname">
            <Input
              autoFocus
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void save();
              }}
            />
          </Field>
          <FieldRow label="Colour">
            <ToggleGroup
              size="xs"
              value={[color]}
              onValueChange={(value) => {
                if (value[0]) setColor(value[0]);
              }}
            >
              {ACCOUNT_COLORS.map((c) => (
                <ToggleGroupItem key={c.id} value={c.value} aria-label={c.id}>
                  <span aria-hidden className="size-3.5 rounded-full" style={{ backgroundColor: c.value }} />
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </FieldRow>
          <ErrorLine error={error} />
        </ModalBody>
        <DialogFooter onCancel={() => onOpenChange(false)} confirmLabel="Save" pending={pending} onConfirm={() => void save()} />
      </ModalPanel>
    </Dialog>
  );
}
