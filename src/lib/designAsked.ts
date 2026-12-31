// A design was just asked for. The call that asked says so here, and the
// design status bar reads again at once (31 Dec 2026). The calendar can be
// gone by the time the server answers: a person who pressed Create designs
// and went straight to another page saw no bar there, because only the
// calendar told it.

const listeners = new Set<() => void>();

/** Hear every design asked for in this window; returns the way to stop. */
export function onDesignAsked(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Called once the server has taken the request. */
export function designAsked(): void {
  listeners.forEach((listener) => listener());
}
