import { cn } from "@/lib/utils";

/**
 * A person's avatar: their picture when one is given, otherwise their
 * initials on a circle whose colour comes from the name, so the same person
 * always gets the same colour. The initials are decoration; the name is
 * always written beside the avatar.
 */

const TONES = [
  "bg-primary/20 text-primary",
  "bg-info/20 text-info",
  "bg-success/20 text-success",
  "bg-warning/20 text-warning",
];

const SIZES = { sm: "h-8 w-8 t-label font-semibold", default: "h-10 w-10 t-badge", lg: "h-12 w-12 t-h4" } as const;

function initialsOf(name: string | null | undefined): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  const first = words[0][0] ?? "";
  const last = words.length > 1 ? words[words.length - 1][0] ?? "" : words[0][1] ?? "";
  return (first + last).toUpperCase();
}

function toneOf(name: string | null | undefined): string {
  let h = 0;
  for (const c of name ?? "") h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

export function Avatar({ name, src, size = "default", className }: { name: string | null | undefined; src?: string | null; size?: keyof typeof SIZES; className?: string }) {
  const box = cn("inline-flex shrink-0 items-center justify-center rounded-full overflow-hidden", SIZES[size], className);
  if (src) return <img src={src} alt="" className={cn(box, "object-cover")} />;
  return <span className={cn(box, toneOf(name), "ring-1 ring-inset ring-white/10")} aria-hidden="true">{initialsOf(name)}</span>;
}
