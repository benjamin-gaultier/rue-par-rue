#!/usr/bin/env node
/**
 * Fixed eye-level pictures of the 3D view, the same every time, to compare two builds.
 *
 *     node tools/shots/shots.mjs shoot --out shots/main
 *     node tools/shots/shots.mjs ab --before-dist ../main/web/dist --after-dist web/dist --out shots/ab
 *
 * Built on the smoke test (tools/smoke): headless Chrome over the DevTools protocol, nothing from npm.
 * See README.md.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { launch, sleep } from '../smoke/browser.mjs'
import { classify, serve } from '../smoke/lib.mjs'
import { compareSets, decodePng, encodePng, pick, plan, sheetHtml } from './lib.mjs'

process.stdout.on('error', () => {})

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..')

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dist: { type: 'string', default: join(ROOT, 'web', 'dist') },
    out: { type: 'string' },
    shots: { type: 'string', default: join(HERE, 'shots.json') },
    only: { type: 'string' },
    gl: { type: 'string', default: 'gpu' },
    chrome: { type: 'string' },
    timeout: { type: 'string', default: '180' },
    measure: { type: 'boolean', default: false },
    before: { type: 'string' },
    after: { type: 'string' },
    'before-dist': { type: 'string' },
    'after-dist': { type: 'string' },
    dir: { type: 'string' },
    help: { type: 'boolean', short: 'h' }
  }
})

const USAGE = `Usage: node tools/shots/shots.mjs <command> [options]

  shoot    --out DIR [--dist DIR] [--only PREFIXES] [--measure]   take the shots of one build
  compare  --before DIR --after DIR --out DIR                     diff two sets of shots, with a contact sheet
  ab       --before-dist DIR --after-dist DIR --out DIR           shoot two builds, then compare them
  sheet    --dir DIR                                              a contact sheet of one set

  --gl gpu|software   this computer's GPU (default) or SwiftShader
  --chrome PATH       the browser to use
  --shots FILE        the shot list (default tools/shots/shots.json)
  --only PREFIXES     only shots whose id starts with one of these (comma-separated)
  --measure           also run rpr.measure() (frame time) and save measure.json
  --timeout SECONDS   how long the island may take to load (default 180)`

const readJson = (f) => JSON.parse(readFileSync(f, 'utf8'))
const ago = (t) => `${((Date.now() - t) / 1000).toFixed(1)} s`

/** Bytes of the built site's scripts and styles: the bundle size the look stream must not grow. */
function bundleBytes(dist) {
  const dir = join(dist, 'assets')
  if (!existsSync(dir)) return null
  const out = { js: 0, css: 0 }
  for (const f of readdirSync(dir)) {
    if (f.endsWith('.js')) out.js += statSync(join(dir, f)).size
    else if (f.endsWith('.css')) out.css += statSync(join(dir, f)).size
  }
  return out
}

/** Hide everything but the 3D picture and the period look: the shots show the street, not the interface. */
const HIDE_UI = `(() => {
  const map = window.rpr.map.getContainer()
  let el = map
  while (el && el !== document.body) {
    for (const s of el.parentElement.children) if (s !== el) s.style.visibility = 'hidden'
    el = el.parentElement
  }
  for (const c of map.children) {
    if (c.classList.contains('maplibregl-canvas-container') || /^period-/.test(c.getAttribute('class') ?? '')) continue
    c.style.visibility = 'hidden'
  }
  return true
})()`

/** Wait until the page has drawn `n` more frames of the detailed island. */
async function frames(page, n, timeout = 20000) {
  const from = await page.eval('window.rpr.city().frames')
  const end = Date.now() + timeout
  for (;;) {
    const now = await page.eval('(window.rpr.map.triggerRepaint(), window.rpr.city().frames)')
    if (now >= from + n) return
    if (Date.now() > end) throw new Error(`the detailed island drew ${now - from} of ${n} frames`)
    await sleep(50)
  }
}

async function shoot(dist, out) {
  if (!existsSync(join(dist, 'index.html'))) throw new Error(`No built site in ${dist}: run "npm run build" in web/ first.`)
  const doc = readJson(args.shots)
  const list = pick(plan(doc), args.only)
  if (!list.length) throw new Error('No shot to take')
  const { width, height } = doc.viewport ?? { width: 1280, height: 720 }
  mkdirSync(out, { recursive: true })
  const { server, port } = await serve(dist)
  const localHost = `127.0.0.1:${port}`
  const events = []
  const inflight = new Map()
  let lastRequest = Date.now()
  let browser
  const started = Date.now()
  const meta = { dist: resolve(dist), when: new Date().toISOString(), gl: args.gl, viewport: { width, height }, bundle: bundleBytes(dist), shots: [] }
  try {
    browser = await launch({ chrome: args.chrome, gl: args.gl, width, height })
    const { page } = browser
    page.handlers.push((method, p) => {
      if (method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'warning'))
        // Without the stack: a failed map tile from another site names this site's scripts in its stack.
        events.push({ kind: p.type, text: p.args.map((o) => (o.value !== undefined ? String(o.value) : (o.description ?? o.type))).join(' ').split(/\n\s+at /)[0].slice(0, 600) })
      else if (method === 'Runtime.exceptionThrown') events.push({ kind: 'exception', text: (p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 600) })
      else if (method === 'Network.requestWillBeSent') {
        // Only the site's own files: map tiles from other sites never stop coming.
        // Workers never report their script as finished: count data and pictures only.
        if (!p.request.url.includes(localHost) || !['Fetch', 'XHR', 'Image'].includes(p.type)) return
        inflight.set(p.requestId, p.request.url)
        lastRequest = Date.now()
      } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
        if (inflight.delete(p.requestId)) lastRequest = Date.now()
      } else if (method === 'Network.responseReceived' && p.response.status >= 400) events.push({ kind: 'request', text: `${p.response.status} ${p.response.url}` })
    })
    await page.send('Runtime.enable')
    await page.send('Network.enable')
    await page.send('Page.enable')
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await page.send('Page.navigate', { url: `http://${localHost}/?debug#y=${list[0].year}&d=3d` })

    const end = Date.now() + Number(args.timeout) * 1000
    for (;;) {
      await sleep(250)
      const ok = await page.eval('!!(window.rpr && window.rpr.city() && window.rpr.city().frames >= 3)').catch(() => false)
      if (ok) break
      const bad = classify(events, localHost).failures
      if (bad.length) throw new Error(`The page failed while loading:\n  ${bad.join('\n  ')}`)
      if (Date.now() > end) throw new Error(`The detailed island did not draw within ${args.timeout} s`)
    }
    console.log(`Island drawn after ${ago(started)}`)
    meta.gpu = await page.eval(`(() => { const gl = window.rpr.map.painter.context.gl; const i = gl.getExtension('WEBGL_debug_renderer_info'); return i ? String(gl.getParameter(i.UNMASKED_RENDERER_WEBGL)) : 'unknown' })()`)

    if (args.measure) {
      const m = await page.eval('window.rpr.measure({ frames: 180 }).then((m) => JSON.stringify(m))')
      writeFileSync(join(out, 'measure.json'), m + '\n')
      const parsed = JSON.parse(m)
      meta.measure = { streetDrawMedianMs: parsed.street.draw.medianMs, streetDrawP95Ms: parsed.street.draw.p95Ms, orbitDrawMedianMs: parsed.orbit.draw.medianMs }
      console.log(`Frame time at street level: median ${parsed.street.draw.medianMs} ms, 95th percentile ${parsed.street.draw.p95Ms} ms`)
    }

    await page.eval(`window.rpr.freeze(${Number(doc.clock ?? 0)})`)
    await page.eval(HIDE_UI)
    for (const s of list) {
      const t0 = Date.now()
      const view = await page.eval(`window.rpr.setCamera(${JSON.stringify({ pos: s.pos, heading: s.heading, lookUp: s.lookUp, height: s.height, year: s.year })})`)
      await page.eval(`window.rpr.freeze(${Number(doc.clock ?? 0)})`) // the city may be new after a year change
      // Settled: three frames drawn, then no file of the site loading for half a second and the map tiles in (or 8 s).
      await frames(page, 3)
      const quietBy = Date.now() + 15000
      while ((inflight.size || Date.now() - lastRequest < 500) && Date.now() < quietBy) await sleep(100)
      if (inflight.size) console.log(`  still loading after 15 s: ${[...inflight.values()].slice(0, 3).join(' ')}`)
      const tilesBy = Date.now() + 4000
      while (!(await page.eval('window.rpr.map.areTilesLoaded()')) && Date.now() < tilesBy) await sleep(150)
      await frames(page, 3)
      const clip = JSON.parse(await page.eval(`JSON.stringify((() => { const r = window.rpr.map.getCanvas().getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), scale: 1 } })())`))
      const shot = await page.send('Page.captureScreenshot', { format: 'png', fromSurface: true, clip })
      const file = `${s.id}.png`
      writeFileSync(join(out, file), Buffer.from(shot.data, 'base64'))
      const stats = await page.eval('(() => { const s = window.rpr.city().stats(); return { triangles: s.triangles, calls: s.calls } })()')
      meta.shots.push({ ...s, file, view, ...stats })
      console.log(`${s.id}: ${ago(t0)}`)
    }
  } finally {
    await browser?.close()
    server.close()
    server.closeAllConnections()
  }
  const sorted = classify(events, localHost)
  meta.errors = [...new Set(sorted.failures)]
  meta.seconds = Math.round((Date.now() - started) / 1000)
  writeFileSync(join(out, 'meta.json'), JSON.stringify(meta, null, 1) + '\n')
  if (meta.errors.length) {
    console.log('\nThe page reported problems:')
    for (const e of meta.errors) console.log('  ' + e)
  }
  console.log(`${meta.shots.length} shots in ${out} (${meta.seconds} s)`)
  return meta
}

/** Print an HTML page to a PNG of its full height, in a fresh browser. */
async function printPage(htmlFile, pngFile) {
  const browser = await launch({ chrome: args.chrome, gl: 'software', width: 1400, height: 900 })
  try {
    const { page } = browser
    await page.send('Page.enable')
    await page.send('Page.navigate', { url: pathToFileURL(htmlFile).href })
    for (let i = 0; i < 100; i++) {
      if (await page.eval(`document.readyState === 'complete' && [...document.images].every((i) => i.complete)`).catch(() => false)) break
      await sleep(100)
    }
    const [w, h] = JSON.parse(await page.eval('JSON.stringify([document.documentElement.scrollWidth, document.documentElement.scrollHeight])'))
    // Headless Chrome hangs on very tall captures: take strips and stitch them.
    const strip = Math.min(h, 2000)
    await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: strip, deviceScaleFactor: 1, mobile: false })
    const out = { width: w, height: h, data: Buffer.alloc(w * h * 4) }
    for (let y = 0; y < h; y += strip) {
      const top = await page.eval(`(window.scrollTo(0, ${y}), window.scrollY)`)
      await sleep(150)
      const part = decodePng(Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
      // The last strip may start higher than asked (the page cannot scroll past its end).
      for (let row = y; row < Math.min(h, y + strip); row++) {
        const src = row - top
        if (src < 0 || src >= part.height) continue
        part.data.copy(out.data, row * w * 4, src * part.width * 4, src * part.width * 4 + Math.min(w, part.width) * 4)
      }
    }
    writeFileSync(pngFile, encodePng(out))
  } finally {
    await browser.close()
  }
}

function loadSet(dir) {
  const meta = existsSync(join(dir, 'meta.json')) ? readJson(join(dir, 'meta.json')) : { shots: [] }
  const pictures = {}
  // The shots of meta.json, or every picture but the contact sheet.
  const files = meta.shots.length ? meta.shots.map((s) => s.file) : readdirSync(dir).filter((f) => f.endsWith('.png') && f !== 'sheet.png')
  for (const f of files) if (existsSync(join(dir, f))) pictures[f.slice(0, -4)] = decodePng(readFileSync(join(dir, f)))
  return { meta, pictures }
}

async function compare(beforeDir, afterDir, out) {
  mkdirSync(join(out, 'diff'), { recursive: true })
  const before = loadSet(beforeDir)
  const after = loadSet(afterDir)
  const rows = compareSets(before.pictures, after.pictures)
  for (const r of rows) if (r.image) writeFileSync(join(out, 'diff', `${r.id}.png`), encodePng(r.image))
  const info = Object.fromEntries([...before.meta.shots, ...after.meta.shots].map((s) => [s.id, s]))
  const changed = rows.filter((r) => r.changed)
  const report = {
    before: resolve(beforeDir),
    after: resolve(afterDir),
    changed: changed.map((r) => r.id),
    unchanged: rows.filter((r) => !r.changed).map((r) => r.id),
    shots: rows.map(({ id, changed, share, note }) => ({ id, role: info[id]?.role ?? '', changed, share, note })),
    bundle: { before: before.meta.bundle ?? null, after: after.meta.bundle ?? null },
    measure: { before: before.meta.measure ?? null, after: after.meta.measure ?? null },
    errors: { before: before.meta.errors ?? [], after: after.meta.errors ?? [] }
  }
  writeFileSync(join(out, 'changes.json'), JSON.stringify(report, null, 1) + '\n')
  const rel = (d) => relative(out, d).split('\\').join('/') || '.'
  writeFileSync(
    join(out, 'sheet.html'),
    sheetHtml({
      title: `Shots: ${changed.length} of ${rows.length} changed`,
      columns: [
        { title: 'Before', dir: rel(beforeDir) },
        { title: 'After', dir: rel(afterDir) },
        { title: 'Changed pixels (red)', dir: 'diff' }
      ],
      rows: rows.map((r) => ({
        id: r.id,
        caption: `${info[r.id]?.role ?? ''} · ${r.changed ? `changed, ${(r.share * 100).toFixed(1)} %` : 'unchanged'}${r.note ? ` · ${r.note}` : ''}`,
        files: [before.pictures[r.id] ? `${r.id}.png` : null, after.pictures[r.id] ? `${r.id}.png` : null, r.image ? `${r.id}.png` : null]
      }))
    })
  )
  await printPage(join(out, 'sheet.html'), join(out, 'sheet.png'))
  console.log(changed.length ? `Changed (${changed.length} of ${rows.length}):` : `No shot changed (${rows.length} compared).`)
  for (const r of changed) console.log(`  ${r.id}  ${(r.share * 100).toFixed(1)} % of pixels${r.note ? `  (${r.note})` : ''}`)
  console.log(`Contact sheet: ${join(out, 'sheet.png')}`)
  return report
}

async function sheet(dir) {
  const { meta, pictures } = loadSet(dir)
  const ids = meta.shots.length ? meta.shots.map((s) => s.id) : Object.keys(pictures).sort()
  const byId = Object.fromEntries(meta.shots.map((s) => [s.id, s]))
  // Two pictures a row keeps the sheet readable.
  const rows = []
  for (let i = 0; i < ids.length; i += 2) {
    const pair = ids.slice(i, i + 2)
    rows.push({ id: pair.join(' · '), caption: pair.map((id) => `${byId[id]?.role ?? ''} ${byId[id]?.near ?? ''}`.trim()).join(' · '), files: pair.map((id) => (pictures[id] ? `${id}.png` : null)) })
  }
  writeFileSync(join(dir, 'sheet.html'), sheetHtml({ title: `Shots of ${meta.dist ?? dir}`, columns: [{ title: '', dir: '.' }, { title: '', dir: '.' }], rows }))
  await printPage(join(dir, 'sheet.html'), join(dir, 'sheet.png'))
  console.log(`Contact sheet: ${join(dir, 'sheet.png')}`)
}

async function main() {
  const command = positionals[0]
  if (args.help || !command) {
    console.log(USAGE)
    return 0
  }
  const need = (...names) => {
    for (const n of names) if (!args[n]) throw new Error(`${command} needs --${n}`)
  }
  if (command === 'shoot') {
    need('out')
    const meta = await shoot(args.dist, args.out)
    await sheet(args.out)
    return meta.errors.length ? 1 : 0
  }
  if (command === 'compare') {
    need('before', 'after', 'out')
    await compare(args.before, args.after, args.out)
    return 0
  }
  if (command === 'ab') {
    need('before-dist', 'after-dist', 'out')
    const a = await shoot(args['before-dist'], join(args.out, 'before'))
    const b = await shoot(args['after-dist'], join(args.out, 'after'))
    await compare(join(args.out, 'before'), join(args.out, 'after'), args.out)
    return a.errors.length || b.errors.length ? 1 : 0
  }
  if (command === 'sheet') {
    need('dir')
    await sheet(args.dir)
    return 0
  }
  throw new Error(`Unknown command "${command}"\n\n${USAGE}`)
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err.message)
    process.exit(2)
  }
)
