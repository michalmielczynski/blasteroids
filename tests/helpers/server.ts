// Shared helpers for the browser-driven (e2e) tests.
//
// Starts a production preview server for the built game and exposes its URL.
// The build is reused when `dist/index.html` is newer than the newest source
// file, otherwise `vite build` runs once (~3 s).
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function newestMtime(dir: string, acc = 0): number {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) acc = newestMtime(full, acc)
    else acc = Math.max(acc, statSync(full).mtimeMs)
  }
  return acc
}

export function sourcesNewerThanDist(): boolean {
  const distIndex = path.join(ROOT, 'dist/index.html')
  if (!existsSync(distIndex)) return true
  return newestMtime(path.join(ROOT, 'src')) > statSync(distIndex).mtimeMs
}

export async function ensureBuild(): Promise<void> {
  if (!sourcesNewerThanDist()) return
  await new Promise<void>((resolve, reject) => {
    const child = spawn('npx', ['vite', 'build'], { cwd: ROOT, stdio: 'pipe' })
    let err = ''
    child.stderr.on('data', (d) => (err += String(d)))
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error('vite build failed: ' + err.slice(-500)))))
  })
}

export interface PreviewServer {
  url: string
  stop: () => Promise<void>
}

/** Starts `vite preview` on a free-ish port and waits until it answers. */
export async function startPreview(port = 4321): Promise<PreviewServer> {
  await ensureBuild()
  const child: ChildProcess = spawn(
    'npx',
    ['vite', 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'],
    { cwd: ROOT, stdio: 'pipe' }
  )

  const url = `http://127.0.0.1:${port}/`
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1000) })
      if (res.ok) break
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 150))
  }

  const stop = async () => {
    child.kill('SIGTERM')
    await new Promise((r) => setTimeout(r, 150))
  }
  return { url, stop }
}
