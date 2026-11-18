export interface HighScoreEntry {
  name: string
  score: number
  date: string
}

type NamePromptCallback = (score: number) => void

// Retro-style seed scores — aliens you try to beat
const SEED_SCORES: HighScoreEntry[] = [
  { name: 'ALIEN',    score: 2000, date: '' },
  { name: 'EMPRESS',  score: 1500, date: '' },
  { name: 'SWARM',    score: 1200, date: '' },
  { name: 'HOVER',    score: 900,  date: '' },
  { name: 'RAIDER',   score: 600,  date: '' },
]

export class HighScoreManager {
  private readonly STORAGE_KEY = 'blasteroids_highscores'
  private readonly PILOT_KEY = 'blasteroids_pilot_name'
  private readonly MAX_SCORES = 10
  private readonly DEFAULT_NAME = 'PILOT'

  private onNamePrompt?: NamePromptCallback
  // Entry written by the last save(): setLatestName() renames exactly this
  // one (several entries can share the default name after cancelled prompts).
  private lastSavedEntry: HighScoreEntry | null = null

  constructor() {}

  setOnNamePrompt(callback: NamePromptCallback): void {
    this.onNamePrompt = callback
  }

  private getScores(): HighScoreEntry[] {
    try {
      const data = localStorage.getItem(this.STORAGE_KEY)
      if (!data) return []
      const parsed: unknown = JSON.parse(data)
      if (!Array.isArray(parsed)) return []
      // Every caller assumes well-formed entries (sorting, slicing, innerHTML
      // rendering), so drop legacy/corrupted shapes instead of throwing on the
      // game-over path. Runs only on game over / welcome-Hall-of-Fame builds.
      const scores: HighScoreEntry[] = []
      for (let i = 0; i < parsed.length; i++) {
        const entry = parsed[i] as Partial<HighScoreEntry> | null | undefined
        if (!entry || typeof entry.name !== 'string' || !Number.isFinite(entry.score)) continue
        scores.push({
          name: entry.name,
          score: entry.score as number,
          date: typeof entry.date === 'string' ? entry.date : '',
        })
      }
      return scores
    } catch {
      // Corrupted data / storage unavailable — start fresh
      return []
    }
  }

  private saveScores(scores: HighScoreEntry[]): void {
    try {
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(scores))
    } catch {
      // Quota exceeded or storage disabled (private mode): keep the session
      // playable instead of throwing out of the game-over handler.
    }
  }

  public save(score: number): boolean {
    const scores = this.getScores()
    const entry: HighScoreEntry = {
      name: this.DEFAULT_NAME,
      score,
      date: new Date().toISOString(),
    }

    // Check if score qualifies for top 10
    if (scores.length < this.MAX_SCORES || score > scores[scores.length - 1].score) {
      scores.push(entry)
      scores.sort((a, b) => b.score - a.score)
      const trimmed = scores.slice(0, this.MAX_SCORES)
      this.saveScores(trimmed)
      this.lastSavedEntry = entry

      // Prompt for name if callback is set
      if (this.onNamePrompt) {
        this.onNamePrompt(score)
      }

      return true
    }

    return false
  }

  public getTopScores(): HighScoreEntry[] {
    const scores = this.getScores()
    // Merge with seed data so there's always something to beat
    const all = [...scores, ...SEED_SCORES]
    return all.sort((a, b) => b.score - a.score).slice(0, this.MAX_SCORES)
  }

  public clear(): void {
    localStorage.removeItem(this.STORAGE_KEY)
  }

  public isTopScore(score: number): boolean {
    const scores = this.getScores()
    if (scores.length < this.MAX_SCORES) return true
    return score > scores[scores.length - 1].score
  }

  public setLatestName(name: string): void {
    const scores = this.getScores()
    let index = -1
    // Prefer the entry this session saved (matched by its timestamp/score):
    // scanning for the last "PILOT" entry down the sorted table could rename
    // an older entry left over from a cancelled prompt.
    const saved = this.lastSavedEntry
    if (saved) {
      for (let i = 0; i < scores.length; i++) {
        if (scores[i].date === saved.date && scores[i].score === saved.score) {
          index = i
          break
        }
      }
    }
    if (index < 0) {
      for (let i = scores.length - 1; i >= 0; i--) {
        if (scores[i].name === this.DEFAULT_NAME) {
          index = i
          break
        }
      }
    }
    if (index < 0) return
    this.lastSavedEntry = null
    if (scores[index].name === name) return
    scores[index].name = name
    this.saveScores(scores)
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
