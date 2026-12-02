// Shared Hall of Fame for Cloudflare Pages Functions (served at /api/hof).
//
// The table lives in Workers KV under one key - a ten-row JSON array. KV is
// eventually consistent across edges and has no cross-instance locks, so a
// concurrent submit can drop one row; for a hobby leaderboard that is the
// accepted trade-off (same semantics as the old single-file server).
//
// The KV namespace must be bound to the Pages project as HOF_KV
// (Settings -> Functions -> KV namespace bindings).

const KEY = 'hof'
const MAX_SCORES = 10
const MAX_NAME = 10

// Retro-style seed scores - aliens you try to beat, identical for every player.
const SEED_SCORES = [
  { name: 'ALIEN', score: 2000, date: '' },
  { name: 'EMPRESS', score: 1500, date: '' },
  { name: 'SWARM', score: 1200, date: '' },
  { name: 'HOVER', score: 900, date: '' },
  { name: 'RAIDER', score: 600, date: '' },
]

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })

/** Uppercase, single-line, at most MAX_NAME chars, no control or shell-ish junk. */
function sanitizeName(name) {
  if (typeof name !== 'string') return null
  const clean = name
    .replace(/\s+/g, ' ')
    .replace(/[^\p{L}\p{N} _.-]/gu, '')
    .trim()
    .slice(0, MAX_NAME)
  return clean.length > 0 ? clean.toUpperCase() : null
}

/** Non-negative integer within a sane range. */
function sanitizeScore(score) {
  const n = typeof score === 'string' ? Number(score) : score
  if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n) || n < 0) return null
  return n > 1_000_000_000 ? null : n
}

async function load(env) {
  // A missing binding must surface as a loud 500, not a silent empty table:
  // otherwise "HOF_KV not bound" is indistinguishable from "nobody scored yet"
  // and the welcome-screen HOF shows only the seed aliens forever.
  if (!env || !env.HOF_KV) {
    throw new Error('HOF_KV KV namespace is not bound to this Pages project')
  }
  // .get() resolves to null when the key is absent (first run) - that is the
  // legitimate empty table, distinct from a binding/read error which throws.
  const parsed = await env.HOF_KV.get(KEY, 'json')
  return Array.isArray(parsed)
    ? parsed.filter((e) => e && typeof e.name === 'string' && Number.isFinite(e.score))
    : []
}

/** The table a player should see: stored rows merged with the seeds. */
async function top(env) {
  const scores = await load(env)
  return [...scores, ...SEED_SCORES].sort((a, b) => b.score - a.score).slice(0, MAX_SCORES)
}

/** Insert a finished run; returns { scores, rank } or null on bad input. */
async function submit(env, name, score) {
  const cleanName = sanitizeName(name)
  const cleanScore = sanitizeScore(score)
  if (cleanName === null || cleanScore === null) return null

  const scores = await load(env)
  const entry = { name: cleanName, score: cleanScore, date: new Date().toISOString() }
  scores.push(entry)
  scores.sort((a, b) => b.score - a.score)
  const stored = scores.slice(0, MAX_SCORES)
  await env.HOF_KV.put(KEY, JSON.stringify(stored))

  const table = [...stored, ...SEED_SCORES].sort((a, b) => b.score - a.score).slice(0, MAX_SCORES)
  const idx = table.findIndex((e) => e.date === entry.date && e.score === entry.score)
  return { scores: table, rank: idx < 0 ? null : idx + 1 }
}

export async function onRequest(context) {
  const { request, env } = context
  const method = request.method

  try {
    if (method === 'GET') {
      return json({ scores: await top(env) })
    }

    if (method === 'DELETE') {
      await env.HOF_KV.delete(KEY)
      return json({ scores: await top(env) })
    }

    if (method === 'POST') {
      const body = await request.text()
      if (body.length > 4096) return json({ error: 'payload too large' }, 413)
      let payload
      try {
        payload = JSON.parse(body || '{}')
      } catch {
        return json({ error: 'invalid json' }, 400)
      }
      const result = await submit(env, payload.name, payload.score)
      if (!result) return json({ error: 'invalid name or score' }, 422)
      return json(result)
    }

    return json({ error: 'method not allowed' }, 405)
  } catch (err) {
    return json({ error: String(err?.message ?? err) }, 500)
  }
}
