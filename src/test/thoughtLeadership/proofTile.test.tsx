// TL01 (hunt 8 Dec 2026). Neria Baruch, piece b7ad6b5d (8 Dec): the post states the Moburst page's facts about her
// (Monopoly GO 1M -> 15M followers, Shorty Award), yet the Proof tile quotes the page's first fact, about Sephora's
// TikTok Shop, which the post never mentions. PieceContext always shows facts[0] of the snapshot (the whole page).
// The tile picks the fact the piece states (proofFactUsed); with none, it names the page alone.
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
import { PieceContext } from "@/components/thought-leadership/PieceEditor";
import { proofFactUsed } from "@/lib/thoughtLeadership";

const piece = {
  id: "pc1", person_id: "p1", client_id: "c1", kind: "post", status: "draft", planned_for: "2026-12-08", topic: "Gaming social lessons",
  angle: "Growing Monopoly GO! from under 1 million to over 15 million followers taught me community beats broadcast.",
  hook: "Scaling Monopoly GO! from under 1 million to over 15 million followers convinced me that social growth lives in the community.",
  body: "That work was recognized with a Shorty Award and a spot in the Reddit Mod Hall of Fame (2024).",
  proof_kind: "proof", proof_id: "pr1",
  proof_snapshot: { kind: "proof", id: "pr1", title: "Sephora TikTok Shop Drop: A Playbook for DTC and App Brands", url: "https://www.moburst.com/blog-sephora", facts: [
    { claim: "Sephora launched on TikTok Shop with a U.S. pilot that began on September 19.", quote: "Sephora made its TikTok Shop debut with a U.S. pilot that kicked off on September 19." },
    { claim: "Neria Baruch grew Monopoly Go's social media following from under 1 million to over 15 million.", quote: "Neria scaled Monopoly Go’s social media from under 1 million to over 15 million followers" },
  ] },
} as any;

describe("TL01: the Proof tile names what the piece rests on", () => {
  it("shows the fact the post states, never an unrelated first fact of the page", () => {
    render(<MemoryRouter><PieceContext piece={piece} proof={null} who="Neria" /></MemoryRouter>);
    const tile = screen.getByText(/Proof/i).closest("div")!.parentElement!.textContent ?? "";
    expect(tile).not.toMatch(/Sephora made its TikTok Shop debut/);
    expect(tile).toMatch(/15 million/);
  });

  it("names the page alone when the piece states none of its facts", () => {
    const other = { ...piece, hook: "Community managers are the new growth team.", body: "Nobody talks about it.", angle: "Community over broadcast." };
    render(<MemoryRouter><PieceContext piece={other} proof={null} who="Neria" /></MemoryRouter>);
    expect(screen.queryByTestId("summary-What it shows")).toBeNull();
    expect(screen.getByText(/Sephora TikTok Shop Drop/)).toBeTruthy();
  });

  it("picks the fact with the most of the piece's own words and numbers", () => {
    const facts = [{ claim: "Revenue grew 40% in 2024." }, { claim: "The team hired 90 people across three offices." }];
    expect(proofFactUsed(facts, ["We hired 90 people this year, across three offices."])).toBe(facts[1]);
    expect(proofFactUsed(facts, ["A post about something else entirely."])).toBeNull();
    expect(proofFactUsed([], ["anything"])).toBeNull();
    // A page's only fact is the one the piece rests on.
    expect(proofFactUsed([facts[0]], ["A post about something else entirely."])).toBe(facts[0]);
  });

  // Review 8 Dec 2026: list numbers and long quotes full of common words picked the wrong fact.
  it("is not swayed by list numbers or a long quote's common words", () => {
    const sephora = { claim: "Sephora's TikTok Shop launch drove 1.2x more mobile app users.", quote: "Brands that win on mobile keep users through retention, not installs: Sephora saw 1.2x more mobile users and better retention across the app." };
    const monopoly = { claim: "Neria Baruch grew Monopoly Go's social media following from under 1 million to over 15 million.", quote: "Neria scaled Monopoly Go's social media from under 1 million to over 15 million followers" };
    const listPost = ["3 things I learned growing Monopoly GO's social media following.\n1. Retention beats installs.\n2. Users stay for the community.\n3. Mobile is where they live."];
    expect(proofFactUsed([sephora, monopoly], listPost)).toBe(monopoly);
    expect(proofFactUsed([sephora, monopoly], ["1. Community managers are the new growth team.\n2. Users stay for people, not features."])).toBeNull();
  });
});
