import type { AntigravityAccountView } from "@shared/contract-antigravity";
import { MoreHorizontal } from "@renderer/chrome/icons";
import { PageEmpty, PageRow, PageSection } from "@renderer/components/page";
import { Button } from "@renderer/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@renderer/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@renderer/components/ui/tooltip";
import { DEFAULT_COLOR } from "@aliax/lib/accounts";
import type { GoogleHost } from "@aliax/lib/googleAccounts";

export interface GoogleSectionProps {
  /** The computers where agy is installed; the section is drawn only when there is one. */
  hosts: GoogleHost[];
  /** Add account on a computer, or Sign in for a signed-out account there. */
  onSignIn: (environmentId: string, account?: AntigravityAccountView) => void;
  onSignOut: (environmentId: string, account: AntigravityAccountView) => void;
}

/**
 * Antigravity's Google accounts on the Accounts page (docs/agents/antigravity.md "Sign-in and sign-out"): one row per
 * account on each computer with agy, laid out as the other providers' rows. Each sign-in lives on the computer that
 * made it, so Add account asks which computer when there are several.
 */
export function GoogleSection({ hosts, onSignIn, onSignOut }: GoogleSectionProps) {
  if (hosts.length === 0) return null;
  const several = hosts.length > 1;
  const adders = hosts.filter((h) => h.may);
  const rows = hosts.flatMap((h) => h.accounts.map((a) => ({ host: h, account: a })));
  return (
    <PageSection
      title="Antigravity"
      action={
        adders.length > 1 ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="sm" />}>Add account</DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {adders.map((h) => (
                <DropdownMenuItem key={h.environmentId} onClick={() => onSignIn(h.environmentId)}>
                  On {h.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : adders.length === 1 ? (
          <Button variant="ghost" size="sm" onClick={() => onSignIn(adders[0].environmentId)}>
            Add account
          </Button>
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <PageEmpty>No accounts saved</PageEmpty>
      ) : (
        rows.map(({ host, account }) => (
          <PageRow
            key={`${host.environmentId}:${account.name}`}
            media={<span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: DEFAULT_COLOR }} />}
            title={<span className="truncate">{account.label}</span>}
            description={several ? (account.email ? `${account.email} on ${host.name}` : `On ${host.name}`) : account.email}
          >
            {host.may ? (
              <span data-slot="account-controls" className="flex items-center gap-2">
                {account.signedIn === false ? (
                  <Button variant="ghost" size="sm" onClick={() => onSignIn(host.environmentId, account)}>
                    Sign in
                  </Button>
                ) : null}
                <DropdownMenu>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More actions for ${account.label}`} className="text-muted-foreground" />} />
                      }
                    >
                      <MoreHorizontal />
                    </TooltipTrigger>
                    <TooltipContent>More</TooltipContent>
                  </Tooltip>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem variant="destructive" onClick={() => onSignOut(host.environmentId, account)}>
                      Sign out…
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            ) : null}
          </PageRow>
        ))
      )}
    </PageSection>
  );
}
