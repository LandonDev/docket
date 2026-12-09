import { createContext, useContext, type ReactElement } from "react";
import { Tip } from "../../components/tip";

/** The view header's width in px (0 before it is measured): what its controls read to know they stand as glyphs alone. */
export const HeaderWidth = createContext(0);

/** Whether a control whose words leave under `below` px stands as its glyph in a header `width` px wide (0: not measured yet). */
export const glyphAlone = (width: number, below: number): boolean => width > 0 && width < below;

/**
 * A header control's name on hover, only while the header is narrower than `below` px, where the control is its
 * glyph alone (Start build and Send notes under 352, Compare under 480: the same widths their container queries
 * hide the words at). Wider, the words are on the button and a tooltip would say them twice.
 */
export function HeaderTip({ label, below, disabled, children }: { label: string; below: number; disabled?: boolean; children: ReactElement }) {
  const width = useContext(HeaderWidth);
  return (
    <Tip label={label} disabled={disabled || !glyphAlone(width, below)}>
      {children}
    </Tip>
  );
}
