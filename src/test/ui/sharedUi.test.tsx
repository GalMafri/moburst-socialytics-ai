// The shared building blocks every screen is drawn with (UI pass, 2 Dec 2026:
// "a lot of ui issues and walls of text and weird cut off text and pop ups").
// Fixed once here so each screen inherits it:
// - a Section reads as one card, its title inside with its content, instead of
//   a title strip standing on its own above a separate box;
// - every pop-up (Dialog, AlertDialog, Sheet, Popover, DropdownMenu, Tooltip)
//   fits the window, scrolls inside itself, and keeps its title, its close
//   button and its actions in view;
// - shared pills, select values and stat labels wrap instead of being cut;
// - Prose keeps a readable measure and short paragraphs.
// jsdom computes no Tailwind, so the layout is asserted through the classes
// that carry it; the look was checked in a browser at 1440, 1280, 1024 and 390.

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Section } from "@/components/ui/section";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/ui/hint";
import { StatusBadge } from "@/components/ui/status-badge";
import { StatCard } from "@/components/ui/stat-card";
import { Prose } from "@/components/ui/prose";
import { Badge } from "@/components/ui/badge";
import { SiteHost } from "@/components/ui/favicon";
import { InsightCard } from "@/components/ui/insight-card";
import { BasedOn } from "@/components/ui/based-on";

const cls = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);

describe("Section", () => {
  it("draws the title inside the same card as its content by default", () => {
    render(
      <Section title="Executive summary">
        <p>Body of the section</p>
      </Section>,
    );
    const card = screen.getByRole("heading", { name: "Executive summary" }).closest(".glass");
    expect(card).not.toBeNull();
    expect(card!.textContent).toContain("Body of the section");
  });

  it("keeps a report chapter's number with the title", () => {
    render(
      <Section title="Where we stand" index={3}>
        <p>Scores</p>
      </Section>,
    );
    const card = screen.getByRole("heading", { name: /Where we stand/ }).closest(".glass");
    expect(card!.textContent).toContain("03");
    expect(card!.textContent).toContain("Scores");
  });

  it("marks its body so a card placed inside it joins the section instead of drawing a second box", () => {
    render(
      <Section title="Top posts">
        <Card>
          <CardContent>Posts</CardContent>
        </Card>
      </Section>,
    );
    const body = screen.getByText("Posts").closest(".section-body");
    expect(body).not.toBeNull();
  });
});

describe("pop-ups fit the window and keep their actions in view", () => {
  it("Dialog: capped to the window, scrolls inside, title, close and actions stay put", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit this suggested test</DialogTitle>
          </DialogHeader>
          <p>Long body</p>
          <DialogFooter>
            <button type="button">Save</button>
          </DialogFooter>
        </DialogContent>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    expect(cls(dialog)).toEqual(expect.arrayContaining(["max-h-[calc(100dvh-2rem)]", "overflow-y-auto", "w-[calc(100%-2rem)]"]));
    expect(cls(screen.getByText("Save").parentElement)).toContain("sticky");
    expect(cls(screen.getByText("Edit this suggested test").parentElement)).toContain("sticky");
    expect(cls(screen.getByRole("button", { name: "Close" }))).toContain("sticky");
  });

  // A footer pinned at bottom-0 inside the 24px padding left a strip under the
  // buttons where the scrolled body showed through (calendar helper, 2 Dec
  // 2026). The pin, the padding under the buttons and the cover are held with
  // !important, so a screen that pins its own footer the old way (bottom-0,
  // py-3, a see-through background) still meets the edge.
  it.each([
    ["DialogFooter", DialogFooter],
    ["SheetFooter", SheetFooter],
    ["AlertDialogFooter", AlertDialogFooter],
  ] as const)("%s reaches the bottom edge whatever a screen passes", (_name, Footer) => {
    render(
      <Footer className="gap-2 sm:gap-0 sticky bottom-0 z-10 -mx-6 -mb-6 px-6 py-3 bg-[rgba(10,11,15,0.94)]">
        <button type="button">Save</button>
      </Footer>,
    );
    const footer = screen.getByText("Save").parentElement;
    expect(cls(footer)).toEqual(expect.arrayContaining(["!-bottom-6", "!-mb-6", "!pb-6", "!bg-[rgb(10,11,15)]", "!gap-2"]));
  });

  it("AlertDialog: capped to the window, scrolls inside, actions stay put", () => {
    render(
      <AlertDialog open>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this?</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>,
    );
    const dialog = screen.getByRole("alertdialog");
    expect(cls(dialog)).toEqual(expect.arrayContaining(["max-h-[calc(100dvh-2rem)]", "overflow-y-auto", "w-[calc(100%-2rem)]"]));
    expect(cls(screen.getByText("Delete").parentElement)).toContain("sticky");
  });

  it("Sheet: full width on a phone, a real column on a desktop, scrolls inside, actions stay put", () => {
    render(
      <Sheet open>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Edit</SheetTitle>
          </SheetHeader>
          <SheetFooter>
            <button type="button">Save</button>
          </SheetFooter>
        </SheetContent>
      </Sheet>,
    );
    const sheet = screen.getByRole("dialog");
    expect(cls(sheet)).toEqual(expect.arrayContaining(["w-full", "sm:max-w-xl", "overflow-y-auto"]));
    expect(cls(sheet)).not.toContain("sm:max-w-sm");
    expect(cls(screen.getByText("Save").parentElement)).toContain("sticky");
    expect(cls(screen.getByRole("button", { name: "Close" }))).toContain("sticky");
  });

  it("Popover: never taller or wider than the room the window has", () => {
    render(
      <Popover open>
        <PopoverTrigger>Open</PopoverTrigger>
        <PopoverContent>Inside</PopoverContent>
      </Popover>,
    );
    const pop = screen.getByText("Inside");
    expect(cls(pop)).toEqual(
      expect.arrayContaining(["max-h-[var(--radix-popover-content-available-height)]", "overflow-y-auto", "max-w-[calc(100vw-1rem)]"]),
    );
  });

  it("DropdownMenu: a long menu scrolls inside the window", () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>One</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const menu = screen.getByRole("menu");
    expect(cls(menu)).toEqual(expect.arrayContaining(["max-h-[var(--radix-dropdown-menu-content-available-height)]", "overflow-y-auto"]));
  });

  it("Tooltip: wraps inside the window", () => {
    render(
      <TooltipProvider>
        <Tooltip open>
          <TooltipTrigger>Hover</TooltipTrigger>
          <TooltipContent>Why this option is not available</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );
    const tip = screen.getAllByText("Why this option is not available")[0].closest("[data-side]");
    expect(cls(tip)).toEqual(expect.arrayContaining(["max-w-[min(20rem,calc(100vw-1rem))]", "break-words"]));
  });
});

describe("shared pieces wrap a long value instead of cutting it", () => {
  it("Select shows the whole chosen value", () => {
    render(
      <Select value="a">
        <SelectTrigger aria-label="Client">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="a">Moburst Global Brand Partners International</SelectItem>
        </SelectContent>
      </Select>,
    );
    const trigger = screen.getByRole("combobox", { name: "Client" });
    expect(trigger.className).not.toMatch(/line-clamp|truncate/);
    expect(cls(trigger)).not.toContain("h-10");
    expect(cls(trigger)).toContain("min-h-10");
  });

  it("StatusPill and StatusBadge wrap inside their column rather than running past it", () => {
    render(
      <>
        <StatusPill>Waiting for the brand team to approve the week</StatusPill>
        <StatusBadge tone="warning">Partly sent to Sprout Social</StatusBadge>
      </>,
    );
    for (const text of ["Waiting for the brand team to approve the week", "Partly sent to Sprout Social"]) {
      const pill = screen.getByText(text).closest("span, div")!;
      const own = pill.className.includes("rounded-full") ? pill : pill.parentElement!;
      expect(cls(own)).not.toContain("whitespace-nowrap");
      expect(cls(own)).toContain("max-w-full");
    }
  });

  it("Badge wraps a long value inside its column", () => {
    render(<Badge variant="outline">Engagement rate per post across every channel</Badge>);
    const badge = screen.getByText("Engagement rate per post across every channel");
    expect(cls(badge)).toEqual(expect.arrayContaining(["max-w-full", "break-words"]));
  });

  it("SiteHost shows the whole host", () => {
    render(<SiteHost url="https://www.a-very-long-competitor-domain-name.example.com/about" />);
    const host = screen.getByText(/a-very-long-competitor-domain-name\.example\.com/);
    expect(cls(host)).not.toContain("truncate");
  });

  it("StatCard shows its whole label", () => {
    render(<StatCard label="Average engagement per post across all platforms" value="1,204" />);
    expect(cls(screen.getByText("Average engagement per post across all platforms"))).not.toContain("truncate");
  });
});

describe("an insight reads as a headline over points", () => {
  it("InsightCard lays the rest of a long insight out one sentence to a point, every word kept", () => {
    const text =
      "Channel mix remains the clearest gap: competitors post on TikTok three times a week. " +
      "Their short videos earn twice the engagement of their static posts. " +
      "The client has not posted on TikTok in the period.";
    const { container } = render(<InsightCard text={text} />);
    expect(screen.getByRole("heading", { name: "Channel mix remains the clearest gap" })).toBeTruthy();
    const points = container.querySelectorAll("li");
    expect(points.length).toBe(3);
    expect(container.textContent).toContain("The client has not posted on TikTok in the period.");
  });

  it("lists several sources one to a line under Based on", () => {
    const { container } = render(<InsightCard text="Reels lead reach." basedOn="RivalIQ engagement, 30 days; public profiles; the client's Sprout export" />);
    expect(screen.getByText("Based on")).toBeTruthy();
    expect([...container.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "RivalIQ engagement, 30 days",
      "public profiles",
      "the client's Sprout export",
    ]);
  });

  it("keeps a single source as one sentence", () => {
    render(<BasedOn text="public profiles" />);
    expect(screen.getByText("Based on public profiles.")).toBeTruthy();
  });
});

describe("Prose reads as short paragraphs at a readable measure", () => {
  const passage =
    "Engagement rose 18% month over month, led by short videos on Instagram. " +
    "LinkedIn held steady while posting fell by a third, so each post worked harder. " +
    "TikTok is still the weakest channel, with reach under a tenth of the competitor average.";

  it("caps the line length on the block itself", () => {
    const { container } = render(<Prose text={passage} className="t-body" />);
    expect(cls(container.firstElementChild)).toContain("max-w-[68ch]");
  });

  it("breaks a three-sentence slab into short paragraphs and keeps every word", () => {
    const { container } = render(<Prose text={passage} />);
    const paragraphs = container.querySelectorAll("p");
    expect(paragraphs.length).toBeGreaterThan(1);
    expect(container.textContent!.replace(/\s+/g, " ")).toContain("TikTok is still the weakest channel");
    expect(container.textContent!.replace(/\s+/g, "")).toBe(passage.replace(/\s+/g, ""));
  });
});
