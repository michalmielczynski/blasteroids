// Server-side Hall of Fame: one JSON file, no dependencies.
//
// The table lives here instead of in each player's localStorage, so the list is
// shared between browsers and survives a cleared cache. Storage is a plain file
// because this is a leaderboard of ten rows, not a database: an atomic
// tmp+rename write is enough and there is nothing to migrate.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))

export const MAX_SCORES = 10
export const MAX_NAME = 10

// Retro-style seed scores — aliens you try to beat. They live on the server so
// every player races the same table.
export const SEED_SCORES = [
  { name: 'ALIEN', score: 2000, date: '' },
  { name: 'EMPRESS', score: 1500, date: '' },
  { name: 'SWARM', score: 1200, date: '' },
  { name: 'HOVER', score: 900, date: '' },
  { name: 'RAIDER', score: 600, date: '' },
]

export class HallOfFame {
  #path
  #scores = null
  #writeQueue = Promise.resolve()

  constructor(path = join(HERE, 'hof.json')) {
    this.#path = path
  }

  /** Stored rows only (no seeds, no sorting) - loaded once, then cached. */
  async #load() {
    if (this.#scores) return this.#scores
    try {
      const parsed = JSON.parse(await readFile(this.#path, 'utf8'))
      this.#scores = Array.isArray(parsed)
        ? parsed.filter((e) => e && typeof e.name === 'string' && Number.isFinite(e.score))
        : []
    } catch {
      // Missing or unreadable file: start from an empty table, not a crash.
      this.#scores = []
    }
    return this.#scores
  }

  async #persist() {
    // Serialize writes: two players submitting in the same tick must not race
    // on the same tmp file or interleave partial JSON.
    this.#writeQueue = this.#writeQueue.then(async () => {
      const tmp = `${this.#path}.${process.pid}.tmp`
      await mkdir(dirname(this.#path), { recursive: true })
      await writeFile(tmp, JSON.stringify(this.#scores, null, 2), 'utf8')
      await rename(tmp, this.#path)
    }).catch(() => { /* keep serving from memory if the disk refuses */ })
    return this.#writeQueue
  }

  /** The table a player should see: stored rows merged with the seeds. */
  async top() {
    const scores = await this.#load()
    return [...scores, ...SEED_SCORES]
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_SCORES)
  }

  /**
   * Insert a finished run. Returns the new table and the rank the player got
   * (1-based, or null when the score did not make the cut).
   */
  async submit(name, score) {
    const cleanName = sanitizeName(name)
    const cleanScore = sanitizeScore(score)
    if (cleanName === null || cleanScore === null) return null

    const scores = await this.#load()
    const entry = { name: cleanName, score: cleanScore, date: new Date().toISOString() }
    scores.push(entry)
    scores.sort((a, b) => b.score - a.score)
    this.#scores = scores.slice(0, MAX_SCORES)

    // Rank is measured against the table the player will actually be shown,
    // seeds included, so a run that only beats an alien still reports a rank.
    const table = await this.top()
    const rank = table.findIndex((e) => e.date === entry.date && e.score === entry.score)

    await this.#persist()
    return { scores: table, rank: rank < 0 ? null : rank + 1 }
  }

  async clear() {
    await this.#load()
    this.#scores = []
    await this.#persist()
    return this.top()
  }
}

/** Uppercase, single-line, at most MAX_NAME chars, no control or shell-ish junk. */
export function sanitizeName(name) {
  if (typeof name !== 'string') return null
  const clean = name.replace(/\s+/g, ' ').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, MAX_NAME)
  return clean.length > 0 ? clean.toUpperCase() : null
}

/** Non-negative integer within a sane range. */
export function sanitizeScore(score) {
  const n = typeof score === 'string' ? Number(score) : score
  if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n) || n < 0) return null
  return n > 1_000_000_000 ? null : n
}

/**
 * Fetch-style handler for GET/POST/DELETE /api/hof. Returns true when it took
 * the request, so the caller can fall through to static files otherwise.
 */
export function createHofHandler(hof) {
  const send = (res, status, body) => {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(JSON.stringify(body))
  }

  return async function handle(req, res) {
    const url = new URL(req.url ?? '/api/hof', 'http://localhost')
    if (url.pathname !== '/api/hof') return false

    try {
      if (req.method === 'GET') {
        send(res, 200, { scores: await hof.top() })
        return true
      }

      if (req.method === 'DELETE') {
        send(res, 200, { scores: await hof.clear() })
        return true
      }

      if (req.method === 'POST') {
        let body = ''
        req.on('data', (chunk) => {
          body += chunk
          // A leaderboard post is tiny; anything bigger is a junk client.
          if (body.length > 4096) req.destroy()
        })
        await new Promise((resolve) => req.on('end', resolve))

        let payload
        try {
          payload = JSON.parse(body || '{}')
        } catch {
          send(res, 400, { error: 'invalid json' })
          return true
        }

        const result = await hof.submit(payload.name, payload.score)
        if (!result) {
          send(res, 422, { error: 'invalid name or score' })
          return true
        }
        send(res, 200, result)
        return true
      }

      send(res, 405, { error: 'method not allowed' })
      return true
    } catch (err) {
      send(res, 500, { error: String(err?.message ?? err) })
      return true
    }
  }
}
