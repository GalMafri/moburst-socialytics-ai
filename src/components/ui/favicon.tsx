import { cn } from "@/lib/utils";

/** A web address's host, without "www.". The address itself when it cannot be read. */
function hostOf(url: string): string {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** A site's small icon, from its host. Decoration: the site's name is always written beside it. */
export function Favicon({ url, className }: { url: string; className?: string }) {
  return (
    <img
      src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostOf(url))}&sz=32`}
      alt=""
      loading="lazy"
      className={cn("h-5 w-5 shrink-0 rounded-[8px] bg-white/10", className)}
    />
  );
}

/** The host to show under a site's name. */
export function SiteHost({ url, className }: { url: string; className?: string }) {
  // Wraps rather than cutting: a host is one long word, so it may break anywhere.
  return <span className={cn("min-w-0 [overflow-wrap:anywhere]", className)}>{hostOf(url)}</span>;
}
