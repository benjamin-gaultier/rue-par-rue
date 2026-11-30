/**
 * The names of the shopkeepers listed in the Paris directories of 1835 and
 * 1837 (directories.ts), lettered on the fascias of the 1836 shopfronts.
 *
 * The directories give a name, a trade and an address, but no frontage. So
 * the listed shops of a building are put on its street-side shop runs in
 * the order the directory file lists them, one per run, and listings left
 * over when the runs run out are not drawn. Which run a name lands on is a
 * choice of this code, not a fact of the source.
 *
 * A name shows only in the years around the directories (NAME_YEARS): shops
 * changed hands often, and no source here says who kept a shop before or
 * after. Outside those years, and in buildings with no listing, the fascia
 * keeps the generic trade picked by hash (tradeOf in facades.ts).
 *
 * The names are drawn on a second atlas at load (the sign atlas of signs.ts
 * holds only the trades' words), one cell of 512 × 32 pixels per shop, four
 * cells a row, as many rows as the area needs. Its bottom row of cells holds
 * no name: its bottom pixels store each cell's inked width (pixel `cell`)
 * and the listed trade (pixel `TRADE_PIXELS + cell`).
 */

import * as THREE from 'three'
import type { CityModule } from './city3d'
import type { BuildingSpec } from './citygen'
import { loadDirectories, type Listing } from './directories'
import { TRADE } from './signs'

/** The directories are of 1835 and 1837; their names show from 1830 to 1842, five years either side. */
export const NAME_YEARS: [number, number] = [1830, 1843]

/**
 * The atlas is only as tall as its names need, up to `height`: 4096 pixels, which every
 * WebGL2 device in use takes, though the standard promises only 2048.
 */
export const NAME_ATLAS = { width: 2048, height: 4096, cols: 4, cellW: 512, cellH: 32 }
/** Most names one atlas holds: every row of cells but the bottom one. */
export const MAX_NAMES = NAME_ATLAS.cols * (NAME_ATLAS.height / NAME_ATLAS.cellH - 1)
const TRADE_PIXELS = NAME_ATLAS.width / 2

/** A listed shop as a fascia letters it: the text, and the trade (index into TRADES) for a front too narrow for the name. */
export interface ShopName {
  text: string
  trade: number
}

/** A building's listed shops, handed out to its shop runs in order (addShopfronts in facades.ts). */
export interface ShopNames {
  list: ShopName[]
  next: number
  /** The atlas cells, shared by every building: a name gets one when a front letters it. */
  cells: ShopName[]
}

/** The next listed shop of a building, with its atlas cell; null when none is left or the atlas is full. */
export function takeShopName(s: ShopNames | undefined): { cell: number; trade: number } | null {
  if (!s || s.next >= s.list.length || s.cells.length >= MAX_NAMES) return null
  const name = s.list[s.next++]
  s.cells.push(name)
  return { cell: s.cells.length - 1, trade: name.trade }
}

/** What the shopkeeper of each trade was called in the 1830s, after the name on the fascia. */
const KEEPER: Record<string, string> = {
  wine: 'MARCHAND DE VINS',
  wine2: 'MARCHAND DE VINS',
  bakery: 'BOULANGER',
  tobacco: 'DÉBITANT DE TABAC',
  cafe: 'LIMONADIER',
  hotel: 'HÔTEL GARNI',
  mercer: 'MERCIER',
  books: 'LIBRAIRE',
  butcher: 'BOUCHER',
  horse: 'BOUCHER',
  barber: 'COIFFEUR',
  grocer: 'ÉPICIER',
  pharmacy: 'PHARMACIEN',
  dairy: 'FRUITIER',
  pork: 'CHARCUTIER',
  clocks: 'HORLOGER',
  gold: 'ORFÈVRE',
  stationer: 'PAPETIER',
  restaurant: 'RESTAURATEUR',
  pastry: 'PÂTISSIER'
}

/**
 * The name as a fascia would letter it: in capitals, without the
 * directory's bracketed first names and titles, except a widow's ("(Ve)").
 */
export function fasciaName(name: string): string {
  const widow = /\((?:Ve|Vve|veuve)\b[^)]*\)/i.test(name)
  const bare = name
    .replace(/\([^)]*\)?/g, ' ')
    .replace(/[,;.]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return ((widow ? 'VEUVE ' : '') + bare).toLocaleUpperCase('fr')
}

/** The fascia's text for a listing with a trade ("ROUDERON ÉPICIER"), or null when it has none the fronts letter. */
export function shopNameOf(l: Listing): ShopName | null {
  if (!l.trade || !(l.trade in TRADE)) return null
  const name = fasciaName(l.name)
  if (!name) return null
  return { text: `${name} ${KEEPER[l.trade] ?? ''}`.trim(), trade: TRADE[l.trade] }
}

/** The listed shops of a building, in the directory file's order, each name once. */
export function shopNamesOf(list: Listing[]): ShopName[] {
  const seen = new Set<string>()
  const out: ShopName[] = []
  for (const l of list) {
    const s = shopNameOf(l)
    if (!s || seen.has(s.text)) continue
    seen.add(s.text)
    out.push(s)
  }
  return out
}

/**
 * Give each building standing in the directories' years its listed shops.
 * Returns the atlas cells, filled as buildCity letters the fronts.
 */
export function assignShopNames(specs: BuildingSpec[], ids: (string | undefined)[], buildings: Record<string, Listing[]>): ShopName[] {
  const cells: ShopName[] = []
  specs.forEach((spec, i) => {
    const id = ids[i]
    const list = id ? buildings[id] : undefined
    if (!list?.length) return
    // Only houses standing in some year the names show.
    if (spec.life[0] >= NAME_YEARS[1] || spec.life[1] <= NAME_YEARS[0]) return
    const named = shopNamesOf(list)
    if (named.length) spec.shops = { list: named, next: 0, cells }
  })
  return cells
}

/** Rows of cells the atlas needs for n names, the bottom row (widths and trades) included. */
export function nameRows(n: number): number {
  return Math.ceil(n / NAME_ATLAS.cols) + 1
}

/** Draw the names on a canvas and return the alpha channel, rows flipped so v grows upward. */
function drawNames(names: ShopName[]): Uint8Array | null {
  if (typeof document === 'undefined' || !names.length) return null
  const { width, cols, cellW, cellH } = NAME_ATLAS
  const height = nameRows(names.length) * cellH
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '700 24px "Bodoni 72", Didot, "Bodoni MT", "Playfair Display", Georgia, "Times New Roman", "Noto Serif", "DejaVu Serif", serif'
  const widths: number[] = []
  names.forEach((n, i) => {
    const x0 = (i % cols) * cellW
    const y0 = Math.floor(i / cols) * cellH
    const natural = ctx.measureText(n.text).width
    const w = Math.min(natural, cellW - 12)
    ctx.save()
    ctx.translate(x0 + cellW / 2, y0 + cellH / 2 + 1)
    ctx.scale(w / natural, 1)
    ctx.fillText(n.text, 0, 0)
    ctx.restore()
    widths.push(w / cellW)
  })
  const data = ctx.getImageData(0, 0, width, height).data
  const out = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const src = y * width * 4
    const dst = (height - 1 - y) * width
    for (let x = 0; x < width; x++) out[dst + x] = data[src + x * 4 + 3]
  }
  names.forEach((n, i) => {
    out[i] = Math.round(Math.min(1, widths[i]) * 255)
    out[TRADE_PIXELS + i] = n.trade
  })
  return out
}

function texture(data: Uint8Array | null, height: number): THREE.DataTexture {
  const tex = data
    ? new THREE.DataTexture(data, NAME_ATLAS.width, height, THREE.RedFormat, THREE.UnsignedByteType)
    : new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat, THREE.UnsignedByteType)
  tex.generateMipmaps = !!data
  tex.minFilter = data ? THREE.LinearMipmapLinearFilter : THREE.NearestFilter
  tex.magFilter = data ? THREE.LinearFilter : THREE.NearestFilter
  tex.anisotropy = 4
  tex.unpackAlignment = 1
  tex.needsUpdate = true
  return tex
}

/** An empty names atlas, until the directories are loaded (and in areas that have none). */
export function emptyNameAtlas(): THREE.DataTexture {
  return texture(null, 1)
}

/** The names atlas as a texture. Redrawn once web fonts are ready. */
export function nameAtlas(names: ShopName[]): THREE.DataTexture {
  const height = nameRows(Math.max(1, names.length)) * NAME_ATLAS.cellH
  const data = drawNames(names)
  const tex = texture(data, height)
  if (data && typeof document !== 'undefined' && document.fonts) {
    document.fonts.ready.then(() => {
      const again = drawNames(names)
      if (again) {
        ;(tex.image.data as Uint8Array).set(again)
        tex.needsUpdate = true
      }
    })
  }
  return tex
}

/** GLSL constants for the detail shader: the names' years and the atlas layout. */
export function nameGlsl(): string {
  return [
    `const float NAME_FROM = ${NAME_YEARS[0].toFixed(1)};`,
    `const float NAME_UNTIL = ${NAME_YEARS[1].toFixed(1)};`,
    `const int NAME_TRADES = ${TRADE_PIXELS};`,
    `const float NAME_CELL = ${(NAME_ATLAS.cellW / NAME_ATLAS.cellH).toFixed(1)};`,
    `const float NAME_PX = ${NAME_ATLAS.cellH.toFixed(1)};`
  ].join('\n')
}

let names: ShopName[] = []

/** Puts the directories' names on the shopfronts of the detailed city. */
const shopNames: CityModule = {
  name: 'shop names',
  async prepare(ctx) {
    names = []
    if (!ctx.files.directories) return
    const dirs = await loadDirectories(ctx.base + ctx.files.directories)
    if (!dirs) return
    names = assignShopNames(ctx.buildings.specs, ctx.buildings.props.map((p) => p.id), dirs.buildings)
  },
  build(ctx) {
    if (!names.length) return
    ctx.uniforms.u_names.value.dispose()
    ctx.uniforms.u_names.value = nameAtlas(names)
  }
}

export default shopNames
