import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

type LogoSurface = { logo_path?: string | null; background?: string | null };
type ClientLogoClient = {
  name: string;
  logo_url?: string | null;
  /** The client's design settings, embedded by the clients query: the stored logo copy and the surface the designs put it on. */
  design_brand_settings?: LogoSurface | LogoSurface[] | null;
};

const COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function surfaceOf(client: ClientLogoClient): { src: string | null; background: string | null } {
  const raw = client.design_brand_settings;
  const settings = (Array.isArray(raw) ? raw[0] : raw) ?? null;
  let stored: string | null = null;
  if (settings?.logo_path) {
    try {
      stored = supabase.storage.from("generated-media").getPublicUrl(settings.logo_path).data.publicUrl || null;
    } catch {
      stored = null;
    }
  }
  const background = settings?.background && COLOR.test(settings.background.trim()) ? settings.background.trim() : null;
  return { src: stored || client.logo_url || null, background };
}

/**
 * The one place a client's logo is drawn: a fixed rounded-rectangle tile (64x40, 48x32 compact: wide enough for a wordmark, a square mark centres in it), the same size,
 * padding, radius and edge in every list and picker (Dec 2026 design pass), the
 * logo contained whole inside it so a wide wordmark is never cropped. The tile's
 * background is the surface the client chose for its logo (the design settings'
 * background), so a dark logo is never lost on a dark card; with no surface it is
 * a neutral glass tile. Without a logo, the client's initials stand in, in the
 * same tile.
 */
export function ClientLogo({ client, size = "default", className }: { client: ClientLogoClient; size?: "default" | "compact"; className?: string }) {
  const { src, background } = surfaceOf(client);
  const compact = size === "compact";
  const tile = cn(
    "inline-flex shrink-0 items-center justify-center overflow-hidden border border-white/10",
    compact ? "h-8 w-12 rounded-[8px] p-1" : "h-10 w-16 rounded-[12px] p-1.5",
    className,
  );
  if (src) {
    return (
      <span data-logo-tile className={cn(tile, !background && "bg-white/[0.06]")} style={background ? { backgroundColor: background } : undefined}>
        <img src={src} alt="" className="h-full w-full object-contain" />
      </span>
    );
  }
  return (
    <span data-logo-tile aria-hidden="true" className={cn(tile, "bg-white/10 t-badge text-white p-0")}>
      {client.name.slice(0, 2).toUpperCase()}
    </span>
  );
}
