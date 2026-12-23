/** The sidebar section a page belongs to; "" for a page no sidebar item stands for (a client's setup), so nothing is highlighted there. */
export function activeNavigationSection(path: string): string {
  if (/^\/clients\/[^/]+\/setup(?:\/|$)/.test(path)) return "";
  if (/^\/clients\/[^/]+\/competitive(?:\/|$)/.test(path) || /^\/competitive(?:\/|$)/.test(path)) return "/competitive";
  if (/^\/clients\/[^/]+\/calendar(?:\/|$)/.test(path) || /^\/calendar(?:\/|$)/.test(path)) return "/calendar";
  if (/^\/thought-leadership\/performance(?:\/|$)/.test(path)) return "/thought-leadership/performance";
  if (/^\/clients\/[^/]+\/thought-leadership(?:\/|$)/.test(path) || /^\/thought-leadership(?:\/|$)/.test(path)) return "/thought-leadership";
  if (/^\/clients\/[^/]+\/analytics(?:\/|$)/.test(path) || /^\/analytics(?:\/|$)/.test(path)) return "/analytics";
  if (/^\/clients\/[^/]+\/(?:reports|analyze)(?:\/|$)/.test(path) || /^\/reports(?:\/|$)/.test(path)) return "/reports";
  if (/^\/clients\/[^/]+\/strategy(?:\/|$)/.test(path) || /^\/strategy(?:\/|$)/.test(path)) return "/strategy";
  if (/^\/usage(?:\/|$)/.test(path)) return "/usage";
  if (/^\/settings(?:\/|$)/.test(path)) return "/settings";
  if (/^\/api-(?:access|docs|keys)(?:\/|$)/.test(path)) return "/api-access";
  return "/";
}
