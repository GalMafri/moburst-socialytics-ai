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

/**
 * Opens the info icon named `About <name>` and waits until its tooltip says
 * `expected`. A tooltip's words often come from a query that answers after
 * the icon is drawn (where a value came from, when the website was read);
 * the open tooltip shows the words as they change, so the test waits for the
 * answer instead of reading the first words it finds.
 */
export async function infoSays(name: string, expected: string | RegExp): Promise<void> {
  const trigger = await screen.findByRole("button", { name: `About ${name}` });
  fireEvent.focus(trigger);
  await waitFor(() => {
    const text = screen.getByRole("tooltip").textContent ?? "";
    if (typeof expected === "string") expect(text).toBe(expected);
    else expect(text).toMatch(expected);
  });
  fireEvent.blur(trigger);
  fireEvent.keyDown(trigger, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
}
