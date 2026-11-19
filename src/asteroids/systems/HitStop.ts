/**
 * Hit-stop: a short window after a heavy hit in which the simulation runs slow,
 * so the impact reads as weight instead of as one more frame of particles.
 *
 * The window is measured in REAL seconds and consumed one frame at a time, so
 * it always ends on time regardless of frame rate — at 8 fps a 0.055 s window
 * is less than one frame, and at 144 fps it is a handful of them.
 */

/** Simulation-time multiplier while a window is open. */
export const HIT_STOP_SCALE = 0.12

/** Longest single window; overlapping triggers must not add up into a freeze. */
export const HIT_STOP_MAX = 0.14

export class HitStop {
  private remaining = 0

  /** Opens (or extends) a window. Triggers do not stack: the longest one wins. */
  public add(seconds: number): void {
    this.remaining = Math.min(HIT_STOP_MAX, Math.max(this.remaining, seconds))
  }

  /**
   * Consumes one real-time frame and returns the delta the simulation should
   * advance by — `realDelta` normally, `realDelta * HIT_STOP_SCALE` inside a
   * window.
   */
  public consume(realDelta: number): number {
    if (this.remaining <= 0) return realDelta
    this.remaining -= realDelta
    return realDelta * HIT_STOP_SCALE
  }

  public get remainingSeconds(): number {
    return Math.max(0, this.remaining)
  }
}
