/**
 * Who hears a take, in words, as the companion service answers it (`GET thread`, `presence`).
 *
 * The service wakes the episode's companion for a take when her session is open, and starts her when none is
 * (`takeStarts`). Until 2026-12-15 the dock knew only who listened, and said "Nobody is listening yet" where a
 * take would have brought her (Episode 590, take 261215050101).
 */

export interface DockPresence {
  state: string;
  takes?: string[];
  /** Her open session: whether a take wakes it. */
  companion?: { session?: string; wakes?: boolean } | null;
  /** A session the service started for a take: `starting`, `started`, `used` or `failed`. */
  start?: { state?: string; detail?: string } | null;
  /** The service starts her for a take nobody listens to. Absent: an earlier service, where the take waits. */
  takeStarts?: boolean;
}

export interface PresenceLine {
  text: string;
  word: string;
  away: boolean;
}

export function presenceLine(who: string, presence: DockPresence | null | undefined, episode: string | null): PresenceLine {
  if (!episode) return { text: "Choose the episode you are speaking in.", word: "no episode", away: true };
  const takes = presence?.takes?.length ? ` take ${presence.takes.join(", ")}` : "";
  switch (presence?.state) {
    case "listening":
      return { text: `${who} is listening.`, word: "listening", away: false };
    case "answering":
      return { text: `${who} is answering${takes}.`, word: `answering${takes}`, away: false };
    case "answered":
      return { text: `${who} has answered and is getting ready to listen again.`, word: "answered", away: false };
    case "waking":
      return { text: `${who}'s session is open, and is given${takes || " your take"} as soon as it is free.`, word: "waking", away: false };
  }
  if (presence?.start?.state === "starting")
    return { text: `${who}'s session is starting in this episode. It hears your take when it is ready.`, word: "starting", away: false };
  if (presence?.companion?.wakes)
    return { text: `${who}'s session is open and not listening. A take you record wakes it.`, word: "open", away: false };
  if (presence?.start?.state === "failed")
    return { text: `${who}'s session did not start${presence.start.detail ? `: ${presence.start.detail}` : ""}. Your take is kept in the episode.`, word: "not started", away: true };
  if (presence?.takeStarts)
    return { text: `No session of ${who}'s is open in this episode. A take you record starts it.`, word: "away", away: true };
  return { text: `Nobody is listening yet. A take waits in the episode until ${who} does.`, word: "away", away: true };
}
