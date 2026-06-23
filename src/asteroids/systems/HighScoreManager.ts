export interface HighScoreEntry {
  name: string
  score: number
  date: string
}

type NamePromptCallback = (score: number) => void

export class HighScoreManager {
  private readonly STORAGE_KEY = 'blasteroids_highscores'
  private readonly MAX_SCORES = 10
  private readonly DEFAULT_NAME = 'PILOT'

  private onNamePrompt?: NamePromptCallback

  constructor() {}

  setOnNamePrompt(callback: NamePromptCallback): void {
    this.onNamePrompt = callback
  }

  private getScores(): HighScoreEntry[] {
    try {
      const data = localStorage.getItem(this.STORAGE_KEY)
      if (data) {
        return JSON.parse(data) as HighScoreEntry[]
      }
    } catch {
      // Corrupted data — start fresh
    }
    return []
  }

  private saveScores(scores: HighScoreEntry[]): void {
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(scores))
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
    return [...scores].sort((a, b) => b.score - a.score).slice(0, this.MAX_SCORES)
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
    // Find and update the most recent entry with default name
    for (let i = scores.length - 1; i >= 0; i--) {
      if (scores[i].name === this.DEFAULT_NAME) {
        scores[i].name = name
        break
      }
    }
    this.saveScores(scores)
  }

  public getDefaultName(): string {
    return this.DEFAULT_NAME
  }
}
