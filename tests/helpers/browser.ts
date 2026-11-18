// Browser helpers for e2e tests: headless Chromium via the puppeteer-core
// dependency that is already used by bench/. Tests skip themselves when no
// browser binary is available instead of failing the whole suite.
import { existsSync } from 'node:fs'
import puppeteer, { type Browser, type Page } from 'puppeteer-core'

const CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable'
].filter(Boolean) as string[]

export function browserPath(): string | null {
  for (const candidate of CANDIDATES) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

export interface Session {
  browser: Browser
  page: Page
  consoleErrors: string[]
  close: () => Promise<void>
}

export async function openGame(url: string, opts: { width?: number; height?: number } = {}): Promise<Session> {
  const executablePath = browserPath()
  if (!executablePath) throw new Error('no chromium binary found (set CHROME_PATH)')

  const browser = await puppeteer.launch({
    executablePath,
    headless: 'new',
    args: [
      '--headless=new',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--allow-unsafe-swiftshader',
      '--no-sandbox',
      '--mute-audio',
      `--window-size=${opts.width ?? 800},${opts.height ?? 450}`
    ]
  })

  const page = await browser.newPage()
  await page.setViewport({ width: opts.width ?? 800, height: opts.height ?? 450 })

  const consoleErrors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  page.on('pageerror', (err) => consoleErrors.push('PAGEERROR: ' + err.message))

  await page.goto(url, { waitUntil: 'load', timeout: 30_000 })

  return {
    browser,
    page,
    consoleErrors,
    close: async () => {
      await browser.close().catch(() => {})
    }
  }
}

/** Counts animation frames over `ms` milliseconds inside the page. */
export async function countFrames(page: Page, ms = 2000): Promise<{ frames: number; fps: number }> {
  const frames = await page.evaluate(async (duration) => {
    let n = 0
    const start = performance.now()
    await new Promise<void>((resolve) => {
      const tick = () => {
        n++
        if (performance.now() - start < duration) requestAnimationFrame(tick)
        else resolve()
      }
      requestAnimationFrame(tick)
    })
    return n
  }, ms)
  return { frames, fps: (frames / ms) * 1000 }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
