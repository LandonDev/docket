import type { ComponentType } from "react";
import type { HtmlRenderReference } from "@shared/htmlRenderReference";

export type PageProps = { reference: HtmlRenderReference; host?: string };
export let PageAction: ComponentType<PageProps> | undefined;
export function bindPageAction(action: ComponentType<PageProps>) {
  PageAction = action;
  return () => {
    if (PageAction === action) PageAction = undefined;
  };
}
