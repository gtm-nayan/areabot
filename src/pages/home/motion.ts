/** The system asks for reduced motion. */
export const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Run `tick` now and every `ms` while the page is visible (only now, if
 * motion is reduced). Returns a function that stops it.
 */
export function every(ms: number, tick: () => void): () => void {
  tick();
  const timer = still ? undefined : setInterval(() => { if (!document.hidden) tick(); }, ms);
  return () => clearInterval(timer);
}
