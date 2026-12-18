/**
 * The few pieces a code step draws with, at the sizes a stranger's phone needs (44px presses and 16px fields on
 * touch, so iOS never zooms). They are Meet's frame's own (src/hosted/meet/frame.tsx), kept here as well so the
 * guest's page takes the code step without Meet's whole frame.
 */
import type { ReactNode } from 'react'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/cn'

/** A field on a public page: 36px and 14px words under a mouse; 44px and 16px on touch. */
export const FIELD = 'h-9 rounded-lg px-3 text-sm pointer-coarse:h-11 pointer-coarse:text-base'
/** A big press: 36px under a mouse, 44px on touch. */
export const BIG = 'h-9 px-4 text-sm pointer-coarse:h-11'

/** A line of words that says what went wrong, in the page's red, announced. */
export function Problem({ id, children, className }: { id?: string; children: ReactNode; className?: string }) {
  return (
    <p id={id} role="alert" className={cn('text-[13px] leading-5 text-destructive', className)}>
      {children}
    </p>
  )
}

/** A quiet line under a form. */
export function Quiet({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-xs leading-[18px] text-pretty text-muted-foreground', className)}>{children}</p>
}

/** An inline press in a quiet line: the link's words, underlined; under a finger it answers over 44px of height. */
export function InlinePress({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <Button variant="link" disabled={disabled} onClick={onClick} className="relative inline h-auto rounded-sm p-0 align-baseline text-[length:inherit] leading-[inherit] font-normal text-link underline decoration-current/40 underline-offset-2 hover:decoration-current pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-3 pointer-coarse:after:content-['']">
      {children}
    </Button>
  )
}
