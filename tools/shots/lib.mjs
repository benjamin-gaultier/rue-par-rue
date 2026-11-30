// The parts of the shots tool that need no browser: the shot list, PNG files, the pixel diff and the contact sheet.
// Tested by web/test/shots.test.mjs.
import { deflateSync, inflateSync } from 'node:zlib'

const rad = (d) => (d * Math.PI) / 180

/** Move `metres` from [lon, lat] along a compass heading (the same sums as web/src/walk.ts). */
export function offset([lon, lat], heading, metres) {
  const r = rad(heading)
  return [lon + (Math.sin(r) * metres) / (111320 * Math.cos(rad(lat))), lat + (Math.cos(r) * metres) / 110574]
}

const metresBetween = ([a, b], [c, d]) => Math.hypot((c - a) * 111320 * Math.cos(rad((b + d) / 2)), (d - b) * 110574)
const bearing = ([a, b], [c, d]) => ((Math.atan2((c - a) * Math.cos(rad((b + d) / 2)), d - b) * 180) / Math.PI + 360) % 360

/** The point `metres` along a line of [lon, lat] points (clamped to its ends). */
export function along(path, metres) {
  let left = Math.max(0, metres)
  for (let i = 0; i < path.length - 1; i++) {
    const l = metresBetween(path[i], path[i + 1])
    if (left <= l && l > 0) {
      const t = left / l
      return [path[i][0] + (path[i + 1][0] - path[i][0]) * t, path[i][1] + (path[i + 1][1] - path[i][1]) * t]
    }
    left -= l
  }
  return path[path.length - 1]
}

/** The length of a line, metres. */
export function lengthOf(path) {
  let l = 0
  for (let i = 0; i < path.length - 1; i++) l += metresBetween(path[i], path[i + 1])
  return l
}

/** Where a walker `metres` along a line stands, and the way it faces: towards the point `ahead` metres further on. */
export function walkView(path, metres, ahead = 6) {
  const pos = along(path, metres)
  const end = lengthOf(path)
  const to = along(path, Math.min(end, metres + ahead))
  const from = metresBetween(pos, to) > 0.5 ? pos : along(path, Math.max(0, end - ahead))
  return { pos, heading: Math.round(bearing(from, to) * 10) / 10 }
}

/** "today" as a number. */
export function yearOf(year, today = new Date().getFullYear()) {
  return year === 'today' ? today : year
}

/**
 * Check shots.json and list every picture to take, in order: one per shot, then one per step of
 * each walk (id-00, id-01 …). Each has { id, year, role, near, pos, heading, lookUp, height }.
 */
export function plan(doc, today = new Date().getFullYear()) {
  const height = doc.height ?? 1.7
  const lookUp = doc.lookUp ?? 0
  const out = []
  const seen = new Set()
  const add = (s) => {
    if (!/^[a-z0-9-]+$/.test(s.id)) throw new Error(`Shot id "${s.id}": use lower case letters, digits and dashes`)
    if (seen.has(s.id)) throw new Error(`Two shots have the id "${s.id}"`)
    seen.add(s.id)
    out.push(s)
  }
  for (const s of doc.shots ?? []) {
    const year = yearOf(s.year, today)
    if (!Number.isInteger(year) || year < 1700 || year > 2100) throw new Error(`Shot "${s.id}": no year`)
    if (!Array.isArray(s.pos) || s.pos.length !== 2 || !s.pos.every(Number.isFinite)) throw new Error(`Shot "${s.id}": pos must be [lon, lat]`)
    if (!Number.isFinite(s.heading)) throw new Error(`Shot "${s.id}": no heading`)
    if (!['target', 'guard'].includes(s.role)) throw new Error(`Shot "${s.id}": role must be target or guard`)
    add({ id: s.id, year, role: s.role, near: s.near ?? '', pos: s.pos, heading: s.heading, lookUp: s.lookUp ?? lookUp, height: s.height ?? height })
  }
  for (const w of doc.walks ?? []) {
    const year = yearOf(w.year, today)
    if (!Array.isArray(w.path) || w.path.length < 2) throw new Error(`Walk "${w.id}": path must be a line of [lon, lat] points`)
    const frames = w.frames ?? 10
    for (let i = 0; i < frames; i++) {
      const id = `${w.id}-${String(i).padStart(2, '0')}`
      const v = walkView(w.path, (w.start ?? 0) + i * (w.step ?? 3))
      add({ id, year, role: 'walk', walk: w.id, near: w.near ?? '', pos: v.pos, heading: v.heading, lookUp: w.lookUp ?? lookUp, height: w.height ?? height })
    }
  }
  return out
}

/** Only the shots whose id starts with one of `prefixes` (a comma-separated list), or all. */
export function pick(shots, prefixes) {
  if (!prefixes) return shots
  const list = String(prefixes).split(',').map((p) => p.trim()).filter(Boolean)
  return shots.filter((s) => list.some((p) => s.id.startsWith(p)))
}

/* ---- PNG: enough to read Chrome's screenshots and write diff images. */

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Read an 8-bit RGB or RGBA PNG, not interlaced. Returns { width, height, data } with RGBA pixels. */
export function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('Not a PNG file')
  let at = 8
  let width = 0
  let height = 0
  let type = 0
  const idat = []
  while (at < buf.length) {
    const len = buf.readUInt32BE(at)
    const kind = buf.toString('latin1', at + 4, at + 8)
    const body = buf.subarray(at + 8, at + 8 + len)
    if (kind === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      const depth = body[8]
      type = body[9]
      if (depth !== 8 || (type !== 2 && type !== 6) || body[12] !== 0) throw new Error('Only 8-bit RGB or RGBA PNGs without interlacing are read')
    } else if (kind === 'IDAT') idat.push(body)
    else if (kind === 'IEND') break
    at += 12 + len
  }
  const bpp = type === 6 ? 4 : 3
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * bpp
  const lines = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const src = y * (stride + 1) + 1
    const dst = y * stride
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? lines[dst + x - bpp] : 0
      const b = y ? lines[dst + x - stride] : 0
      const c = x >= bpp && y ? lines[dst + x - stride - bpp] : 0
      let v = raw[src + x]
      if (filter === 1) v += a
      else if (filter === 2) v += b
      else if (filter === 3) v += (a + b) >> 1
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      lines[dst + x] = v & 0xff
    }
  }
  const data = Buffer.alloc(width * height * 4)
  for (let i = 0, j = 0; i < width * height; i++, j += bpp) {
    data[i * 4] = lines[j]
    data[i * 4 + 1] = lines[j + 1]
    data[i * 4 + 2] = lines[j + 2]
    data[i * 4 + 3] = bpp === 4 ? lines[j + 3] : 255
  }
  return { width, height, data }
}

/** Write RGBA pixels as a PNG. */
export function encodePng({ width, height, data }) {
  const raw = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) data.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  const chunk = (kind, body) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(body.length, 0)
    head.write(kind, 4, 'latin1')
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0)
    return Buffer.concat([head, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/* ---- The pixel diff. */

/** A pixel has changed when one of its channels moved by more than this (out of 255). */
export const PIXEL_TOLERANCE = 12
/** A shot has changed when more than this share of its pixels changed. */
export const SHOT_TOLERANCE = 0.002

/**
 * Compare two pictures of the same size. Returns the share of pixels that changed and a diff
 * picture: the before picture greyed out, with the changed pixels in red.
 */
export function diffImages(a, b, tolerance = PIXEL_TOLERANCE) {
  if (a.width !== b.width || a.height !== b.height) return { changed: 1, sizeChanged: true, image: null }
  const n = a.width * a.height
  const out = Buffer.alloc(n * 4)
  let changed = 0
  for (let i = 0; i < n; i++) {
    const k = i * 4
    const d = Math.max(Math.abs(a.data[k] - b.data[k]), Math.abs(a.data[k + 1] - b.data[k + 1]), Math.abs(a.data[k + 2] - b.data[k + 2]))
    if (d > tolerance) {
      changed++
      out[k] = 255
      out[k + 1] = 0
      out[k + 2] = 0
    } else {
      const g = Math.round((a.data[k] + a.data[k + 1] + a.data[k + 2]) / 3 / 3 + 170)
      out[k] = out[k + 1] = out[k + 2] = g
    }
    out[k + 3] = 255
  }
  return { changed: changed / n, sizeChanged: false, image: { width: a.width, height: a.height, data: out } }
}

/**
 * What changed between two sets of shots. `before` and `after` map shot id to a picture (or null when
 * the shot is missing). Returns one row per id, changed first, then the most changed.
 */
export function compareSets(before, after, shotTolerance = SHOT_TOLERANCE) {
  const ids = [...new Set([...Object.keys(before), ...Object.keys(after)])]
  const rows = ids.map((id) => {
    const a = before[id]
    const b = after[id]
    if (!a || !b) return { id, changed: true, share: 1, note: !a ? 'only after' : 'only before' }
    const d = diffImages(a, b)
    return { id, changed: d.changed > shotTolerance, share: Math.round(d.changed * 10000) / 10000, note: d.sizeChanged ? 'size changed' : '', image: d.image }
  })
  return rows.sort((x, y) => Number(y.changed) - Number(x.changed) || y.share - x.share || x.id.localeCompare(y.id))
}

/* ---- The contact sheet, an HTML page the tool also prints to PNG. */

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

/**
 * A contact sheet. `columns` is a list of { title, dir } (relative to the sheet); `rows` a list of
 * { id, caption, files: [file name per column] }.
 */
export function sheetHtml({ title, columns, rows }) {
  const head = columns.map((c) => `<th>${escape(c.title)}</th>`).join('')
  const body = rows
    .map((r) => {
      const cells = r.files.map((f, i) => `<td>${f ? `<img src="${escape(`${columns[i].dir}/${f}`)}" alt="">` : '<span class="none">none</span>'}</td>`).join('')
      return `<tr><th class="id">${escape(r.id)}<small>${escape(r.caption ?? '')}</small></th>${cells}</tr>`
    })
    .join('\n')
  return `<!doctype html>
<meta charset="utf-8">
<title>${escape(title)}</title>
<style>
body { margin: 16px; background: #1b1916; color: #e8e2d6; font: 13px/1.3 system-ui, sans-serif; }
h1 { font-size: 16px; font-weight: 600; margin: 0 0 12px; }
table { border-collapse: collapse; }
th, td { padding: 4px; vertical-align: top; text-align: left; }
thead th { font-weight: 600; }
th.id { width: 150px; font-weight: 600; }
th.id small { display: block; font-weight: 400; color: #a9a294; }
img { display: block; width: 384px; height: auto; }
.none { color: #a9a294; }
</style>
<h1>${escape(title)}</h1>
<table>
<thead><tr><th></th>${head}</tr></thead>
<tbody>
${body}
</tbody>
</table>
`
}
