// Headless Chrome over the DevTools protocol, with nothing from npm. Used by the smoke test and the shots tool (tools/shots).
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Chrome, Chromium or Edge: `chrome` if given, then the CHROME variable, then the usual install places. */
export function findBrowser(chrome) {
  const env = process.env
  const list = [chrome, env.CHROME]
  if (process.platform === 'win32') {
    for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LocalAppData]) if (base) list.push(join(base, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    for (const base of [env['ProgramFiles(x86)'], env.ProgramFiles]) if (base) list.push(join(base, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  } else if (process.platform === 'darwin') {
    list.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium')
  } else {
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'])
      for (const dir of (env.PATH ?? '').split(':')) if (dir) list.push(join(dir, name))
  }
  const found = list.find((p) => p && existsSync(p))
  if (!found) throw new Error('No Chrome, Chromium or Edge found. Give one with --chrome <path>.')
  return found
}

/** A small Chrome DevTools Protocol client over Node's own WebSocket. */
export class Page {
  constructor(ws) {
    this.ws = ws
    this.next = 1
    this.waiting = new Map()
    this.handlers = []
    ws.addEventListener('message', (m) => {
      const msg = JSON.parse(m.data)
      if (msg.id) {
        const w = this.waiting.get(msg.id)
        this.waiting.delete(msg.id)
        if (msg.error) w?.fail(new Error(`${w.method}: ${msg.error.message}`))
        else w?.done(msg.result)
      } else for (const h of this.handlers) h(msg.method, msg.params)
    })
  }
  static async open(url) {
    const ws = new WebSocket(url)
    await new Promise((done, fail) => {
      ws.addEventListener('open', done, { once: true })
      ws.addEventListener('error', () => fail(new Error('Could not connect to the browser')), { once: true })
    })
    return new Page(ws)
  }
  send(method, params = {}) {
    const id = this.next++
    return new Promise((done, fail) => {
      this.waiting.set(id, { done, fail, method })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
}

/**
 * Start headless Chrome and open its first page. `gl` is 'software' (SwiftShader, the same on every
 * computer) or 'gpu' (this computer's GPU; Direct3D on Windows). Resolves to { page, close }.
 */
export async function launch({ chrome, gl = 'software', width = 1280, height = 800 } = {}) {
  const browser = findBrowser(chrome)
  const profile = mkdtempSync(join(tmpdir(), 'rpr-browser-'))
  const flags = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    `--window-size=${width},${height}`,
    '--ignore-gpu-blocklist',
    ...(gl === 'gpu' ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
    // GitHub's Linux runners do not let Chrome build its sandbox.
    ...(process.env.CI && process.platform === 'linux' ? ['--no-sandbox'] : []),
    'about:blank'
  ]
  const proc = spawn(browser, flags, { stdio: 'ignore' })
  let page
  const close = async () => {
    try {
      page?.ws.close()
    } catch {}
    if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(proc.pid)], { stdio: 'ignore' })
    else proc.kill('SIGKILL')
    for (let i = 0; i < 10; i++) {
      try {
        rmSync(profile, { recursive: true, force: true })
        break
      } catch {
        await sleep(300) // Chrome is still letting go of its files
      }
    }
  }
  try {
    // Chrome writes the port it chose to this file.
    const portFile = join(profile, 'DevToolsActivePort')
    for (let i = 0; i < 150 && !existsSync(portFile); i++) await sleep(200)
    if (!existsSync(portFile)) throw new Error('The browser did not start.')
    const debugPort = readFileSync(portFile, 'utf8').split('\n')[0].trim()
    let target
    for (let i = 0; i < 50 && !target; i++) {
      const list = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then((r) => r.json()).catch(() => [])
      target = list.find((t) => t.type === 'page')
      if (!target) await sleep(200)
    }
    if (!target) throw new Error('The browser opened no page.')
    page = await Page.open(target.webSocketDebuggerUrl)
    return { page, close }
  } catch (err) {
    await close()
    throw err
  }
}
