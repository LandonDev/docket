import { useEffect } from "react";
import { useEnvironments } from "../lib/connection";
import { bootResumeLine, dismissBootResume, useBootResumeNotices } from "../lib/bootResume";
import { loadToast } from "./toastSync";

/**
 * "7 threads resumed after restart", once per boot of a host, as a toast
 * (with the host's name under it when there are two or more). Mounted once,
 * by the sidebar.
 */
export function useBootResumeToasts(): void {
  const notices = useBootResumeNotices();
  const environments = useEnvironments();
  useEffect(() => {
    if (notices.length === 0) return;
    const lines = notices.map((notice) => ({
      line: bootResumeLine(notice.count),
      host: environments.length > 1 ? environments.find((e) => e.id === notice.environmentId)?.name : undefined,
    }));
    for (const notice of notices) dismissBootResume(notice.environmentId);
    void loadToast().then((toast) => {
      for (const { line, host } of lines) toast(line, host ? { description: host } : undefined);
    });
  }, [environments, notices]);
}
