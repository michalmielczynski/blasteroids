export interface HighScoreEntry {
  name: string
  score: number
  date: string
}

type NamePromptCallback = (score: number) => void

/**
 * Server-backed Hall of Fame: the table lives on the game server (GET /api/hof)
 * so every player on the deployment shares one ranked list. The client keeps a
 * cached copy for synchronous HUD reads; every mutation re-fetches.
 * The pilot name stays local (per-browser convenience).
 */
export class HighScoreManager {
  private readonly PILOT_KEY = 'blasteroids_pilot_name'
  private readonly DEFAULT_NAME = 'PILOT'
  private readonly MAX_SCORES = 10

  private onNamePrompt?: NamePromptCallback
  private onTableUpdated?: (scores: HighScoreEntry[]) => void
  private pendingScore: number | null = null
  private cached: HighScoreEntry[] | null = null

  constructor() {}

  setOnNamePrompt(callback: NamePromptCallback): void {
    this.onNamePrompt = callback
  }

  /** Called after the table is fetched or refreshed. */
  setOnTableUpdated(callback: (scores: HighScoreEntry[]) => void): void {
    this.onTableUpdated = callback
  }

  private notifyTable(): void {
    this.onTableUpdated?.(this.cached ?? [])
  }

  /** Fetch the shared table. Never throws; keeps the stale cache on error. */
  async refresh(): Promise<HighScoreEntry[]> {
    try {
      const res = await fetch('/api/hof', { cache: 'no-store' })
      if (res.ok) {
        const d = await res.json().catch(() => null)
        const scores = d?.scores
        if (Array.isArray(scores)) {
          this.cached = scores.filter(
            (e): e is HighScoreEntry =>
              e && typeof e.name === 'string' && Number.isFinite(e.score),
          )
        }
      }
    } catch {
      // Offline or server down: keep whatever we had.
    }
    this.notifyTable()
    return this.cached ?? []
  }

  /** Synchronous read of the cached shared table (best-effort). */
  public getTopScores(): HighScoreEntry[] {
    return this.cached ?? []
  }

  /**
   * Stage a qualifying score. When a name prompt is wired up it is held until
   * submit()/commitPendingScore() writes it; without a prompt it is submitted
   * immediately (bench/tests). Returns true when the score qualifies.
   */
  public save(score: number): boolean {
    // Flush an earlier pending score under the default name before staging a new one.
    if (this.pendingScore !== null) {
      void this.submit(this.DEFAULT_NAME)
    }
    const table = this.cached ?? []
    const qualifies = table.length < this.MAX_SCORES || score > table[table.length - 1].score
    if (!qualifies) return false
    this.pendingScore = score
    if (this.onNamePrompt) {
      this.onNamePrompt(score)
      return true
    }
    void this.submit(this.DEFAULT_NAME)
    return true
  }

  public hasPendingScore(): boolean {
    return this.pendingScore !== null
  }

  /** Submit the staged score under `name`. No-op without a staged score. */
  public async submit(name: string): Promise<void> {
    const score = this.pendingScore
    this.pendingScore = null
    if (score === null) return
    const clean = (name || '').trim() || this.DEFAULT_NAME
    try {
      const res = await fetch('/api/hof', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ name: clean, score }),
      })
      if (res.ok) {
        const d = await res.json().catch(() => null)
        if (Array.isArray(d?.scores)) this.cached = d.scores
      }
    } catch {
      // Submission failed: re-read the table anyway so the HUD stays sane.
    }
    await this.refresh()
  }

  /** Flush a staged score under the default name (player declined the prompt). */
  public commitPendingScore(): void {
    void this.submit(this.DEFAULT_NAME)
  }

  public getDefaultName(): string {
    return this.DEFAULT_NAME
  }

  public setPilotName(name: string): void {
    try {
      localStorage.setItem(this.PILOT_KEY, name)
    } catch {
      // Storage disabled: the pilot name is only a convenience prefill.
    }
  }

  public getPilotName(): string | null {
    try {
      return localStorage.getItem(this.PILOT_KEY) as string | null
    } catch {
      return null
    }
  }
}
