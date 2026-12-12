// Tap rules for logging a set (UX-17). Opening the "Log the target?" prompt and answering it are different actions:
//  - After a set is logged or undone, further taps on that set are ignored for WINDOW ms, so a double tap can neither
//    log twice nor log and then undo.
//  - A second tap on the same ✓ within WINDOW ms of opening the prompt is a double tap, not consent: ignored.
//  - The explicit answer ("Yes, I did that", or Focus's "Hit target") is never blocked by the prompt having just opened.
//  - In Focus the big button stays put while the set under it changes, so a commit there also guards the exercise:
//    a double tap on "Complete set" cannot log the next set too.
export const WINDOW = 600;
export type Tap = 'toggle' | 'confirm';

export function tapGuard(window = WINDOW) {
  const committedAt = new Map<string, number>();
  const promptAt = new Map<string, number>();
  const recent = (m: Map<string, number>, k: string | undefined, now: number) => k !== undefined && m.has(k) && now - m.get(k)! < window;
  return {
    /** Should this tap be acted on? `group`: the Focus exercise the tap belongs to, if any. */
    allow(key: string, tap: Tap, now: number, group?: string): boolean {
      if (recent(committedAt, key, now) || recent(committedAt, group, now)) return false;
      if (tap === 'toggle' && recent(promptAt, key, now)) return false;
      return true;
    },
    opened(key: string, now: number) { promptAt.set(key, now); },
    committed(key: string, now: number, group?: string) {
      committedAt.set(key, now); promptAt.delete(key);
      if (group !== undefined) committedAt.set(group, now);
    },
  };
}
