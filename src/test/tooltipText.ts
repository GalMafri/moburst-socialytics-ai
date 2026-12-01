// What a tooltip says: focus its trigger (an info icon, a badge or a tile),
// read the tooltip, and close it again so the next one can open.
import { fireEvent, screen, waitFor } from "@testing-library/react";

export async function tooltipOf(trigger: HTMLElement): Promise<string> {
  fireEvent.focus(trigger);
  const tip = await screen.findByRole("tooltip");
  const text = tip.textContent ?? "";
  fireEvent.blur(trigger);
  fireEvent.keyDown(trigger, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  return text;
}

/** The tooltip of the info icon named `About <name>`. */
export async function infoOf(name: string | RegExp): Promise<string> {
  return tooltipOf(await screen.findByRole("button", { name: typeof name === "string" ? `About ${name}` : name }));
}
