// Does localStorage.setItem appear in the profile's LevelDB on disk, promptly?
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import puppeteer from 'puppeteer-core'

const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome'
const profileDir = '/tmp/puppeteer_dev_chrome_profile-lsdisk'
const server = spawn('npx', ['vite', 'preview', '--port', '4179', '--strictPort', '--host', '127.0.0.1'],
  { cwd: process.cwd(), stdio: 'ignore', detached: true })
try {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch('http://127.0.0.1:4179'); if (r.status < 500) break } catch {}
    await new Promise(r => setTimeout(r, 250))
  }
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: true,
    args: ['--headless=new', '--no-first-run', '--user-data-dir=' + profileDir],
    userDataDir: profileDir,
  })
  const page = await browser.newPage()
  await page.goto('http://127.0.0.1:4179/bare.html', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {})
  // fallback: about:blank has no origin for localStorage? use the preview origin
  await page.evaluate(() => {
    localStorage.setItem('dsh_testkey', 'hello:' + Date.now())
  })
  console.log('set done at ' + new Date().toISOString())
  for (let k = 1; k <= 6; k++) {
    await new Promise(r => setTimeout(r, 1000))
    try {
      const dir = profileDir + '/Local Storage/leveldb'
      const files = readdirSync(dir)
      let found = null
      for (const f of files) {
        const s = readFileSync(dir + '/' + f).toString('latin1')
        if (s.includes('dsh_testkey')) { found = f; break }
      }
      console.log('k=' + k + 's files=' + files.join(',') + ' foundIn=' + found)
    } catch (e) {
      console.log('k=' + k + 's read err: ' + String(e.message || e).slice(0, 80))
    }
  }
  await browser.close().catch(() => {})
} finally {
  try { process.kill(-server.pid, 'SIGTERM') } catch {}
}
