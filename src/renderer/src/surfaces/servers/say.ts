import { loadToast } from "../../components/ui/toaster";
import { wordsOf } from "../../lib/servers";

/** A press that failed, where no part of the page can say it: what did not happen, and why. */
export const failed =
  (title: string) =>
  (err: unknown): void =>
    void loadToast().then((toast) => toast.error(title, { description: wordsOf(err) }));

export const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
