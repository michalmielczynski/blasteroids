import puppeteer from 'puppeteer-core'
console.log('launching...')
const t0 = Date.now()
const browser = await Promise.race([
  puppeteer.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    protocolTimeout: 30000,
    args: [
      '--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--allow-unsafe-swiftshader',
      '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=1',
      '--window-size=1280,720', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    ],
    dumpio: true,
  }),
  new Promise((_, rej) => setTimeout(() => rej(new Error('LAUNCH TIMEOUT 45s')), 45000)),
])
console.log('launched in', Date.now() - t0, 'ms')
const page = await browser.newPage()
await page.goto('about:blank')
console.log('title:', await page.evaluate(() => document.title))
await browser.close()
console.log('OK')
