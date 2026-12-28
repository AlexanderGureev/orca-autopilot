// Makes assets/cover.png from the pictures of the routes queue and conflict.
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '..')
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? join(homedir(), 'Library/Caches/ms-playwright/chromium_headless_shell-1260/chrome-headless-shell-mac-arm64/chrome-headless-shell')
})
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
await page.goto(`file://${join(root, 'dev/cover.html')}`)
await page.screenshot({ path: join(root, 'assets/cover.png') })
await browser.close()
