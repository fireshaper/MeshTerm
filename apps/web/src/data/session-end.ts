type Listener = () => void;
const listeners = new Set<Listener>();

/** Runs when this browser is signed out (by the user or an expired session): drop what's theirs. */
export function onSessionEnd(listener: Listener): void {
  listeners.add(listener);
}

export function endSession(): void {
  for (const listener of listeners) listener();
}
