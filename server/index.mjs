// Production entry: serves the built game and the Hall of Fame API.
//
//   npm run build && npm start        # http://localhost:8080
//
// No framework on purpose - the game is a static bundle and the API is two
// routes over a ten-row JSON file.
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, resolve } from 'node:path'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HallOfFame, createHofHandler } from './hof.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DIST = join(ROOT, 'dist')
const PORT = Number(process.env.PORT ?? 8080)

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
}

const hof = new HallOfFame()
const handleHof = createHofHandler(hof)

async function serveStatic(req, res) {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname
  // normalize + reject anything escaping dist: "/../server/hof.json" is a read
  // of a file the browser has no business asking for.
  const rel = normalize(path).replace(/^(\.\.[/\\])+/, '')
  let file = join(DIST, rel)
  if (!file.startsWith(DIST)) {
    res.writeHead(403).end('forbidden')
    return
  }

  try {
    const info = await stat(file)
    if (info.isDirectory()) file = join(file, 'index.html')
    const body = await readFile(file)
    res.writeHead(200, {
      'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    })
    res.end(body)
  } catch {
    // Single-page app: anything the bundle does not ship falls back to index.html.
    try {
      const body = await readFile(join(DIST, 'index.html'))
      res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-cache' })
      res.end(body)
    } catch {
      res.writeHead(404).end('not built - run `npm run build` first')
    }
  }
}

createServer(async (req, res) => {
  if (await handleHof(req, res)) return
  await serveStatic(req, res)
}).listen(PORT, () => {
  console.log(`Blasteroids on http://localhost:${PORT} (Hall of Fame: /api/hof)`)
})
