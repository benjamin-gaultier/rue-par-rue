/**
 * The period look: while walking, the 3D view is printed, grained and
 * darkened at the edges like the photographs of the chosen year, so the
 * model and the archive photos read as one picture.
 *
 * Two parts, both switched by the same button:
 * - the print: how the photograph of the time renders the scene. For black
 *   and white it is an SVG filter on the map's canvas: the colours become
 *   grey as the plate saw them (collodion saw blue and was nearly blind to
 *   red and yellow), then a tone curve gives the print's soft blacks and
 *   creamy whites, a slight tint the paper's tone, and a blur the softness.
 *   Layers above the canvas add grain, the uneven density of the paper and
 *   darker corners. Colour processes keep a plain CSS filter.
 * - the scene: walls as worn as in the photographs, a pale sky and soft
 *   light (`scene`, read by city3d.ts and its shaders as u_period).
 *
 * It changes no data, and the app says so. The worn walls are generic: the
 * same stains on every house, drawn by the shader, not taken from a photo.
 *
 * The processes are those of the photos the app shows: Marville's albumen
 * prints of the 1850s to 1870s, Atget's prints from the 1890s, the
 * Albert-Kahn autochromes of 1907 to 1930s, then black-and-white and colour film.
 */

/** A black-and-white print, as an SVG filter. */
export interface Print {
  /** How much red, green and blue light made the plate dark: its colour sensitivity. Sums to 1. */
  sensitivity: [number, number, number]
  /** The print's tone for grey 0, 0.1, … 1 of the scene: soft blacks, a shoulder in the highlights. */
  curve: number[]
  /** The paper's tint, added to red, green and blue at mid-grey and less toward black and white. */
  tint: [number, number, number]
  /** Softness: blur radius in CSS pixels. */
  blur: number
}

export interface PeriodLook {
  id: 'early' | 'albumen' | 'silver' | 'autochrome' | 'film' | 'colour'
  /** The photographs of the time, for the label: "albumen prints, as Marville's". */
  process: string
  /** A black-and-white print (an SVG filter), or null for a colour process. */
  print: Print | null
  /** CSS filter for the 3D canvas, for colour processes. */
  filter: string
  /** Strength of the grain layer, 0 to 1. */
  grain: number
  /** Colour grain, like the starch grains of an autochrome. */
  colourGrain: boolean
  /** Strength of the uneven density of the paper, 0 to 1. */
  paper: number
  /** Strength of the darkened corners, 0 to 1. */
  vignette: number
  /** How far the 3D scene itself is dressed like the photographs (worn walls, pale sky, soft light), 0 to 1. */
  scene: number
}

/** Collodion and albumen: blue-sensitive plates, nearly blind to red and yellow. */
const BLUE_PLATE: [number, number, number] = [0.1, 0.3, 0.6]

const LOOKS: { until: number; look: PeriodLook }[] = [
  {
    until: 1850,
    look: {
      id: 'early',
      process: 'the first paper prints of the 1840s',
      print: { sensitivity: BLUE_PLATE, curve: [0.09, 0.13, 0.2, 0.29, 0.39, 0.49, 0.59, 0.68, 0.76, 0.83, 0.88], tint: [0.06, 0.0, -0.09], blur: 0.8 },
      filter: '',
      grain: 0.3,
      colourGrain: false,
      paper: 0.5,
      vignette: 0.6,
      scene: 1
    }
  },
  {
    until: 1890,
    look: {
      id: 'albumen',
      process: 'albumen prints, as Marville’s',
      // Measured on Marville's views of the Cité (Paris Musées): blacks at about 0.13, whites at 0.85 to 0.9, warm mid-tones.
      print: { sensitivity: BLUE_PLATE, curve: [0.11, 0.16, 0.25, 0.36, 0.46, 0.56, 0.65, 0.72, 0.78, 0.82, 0.86], tint: [0.045, -0.006, -0.075], blur: 0.5 },
      filter: '',
      grain: 0.16,
      colourGrain: false,
      paper: 0.35,
      vignette: 0.45,
      scene: 1
    }
  },
  {
    until: 1907,
    look: {
      id: 'silver',
      process: 'silver prints, as Atget’s',
      print: { sensitivity: [0.15, 0.4, 0.45], curve: [0.1, 0.13, 0.19, 0.27, 0.36, 0.45, 0.54, 0.63, 0.72, 0.8, 0.88], tint: [0.025, 0.0, -0.04], blur: 0.4 },
      filter: '',
      grain: 0.2,
      colourGrain: false,
      paper: 0.3,
      vignette: 0.4,
      scene: 0.8
    }
  },
  {
    until: 1936,
    look: { id: 'autochrome', process: 'autochrome colour plates, as the Albert-Kahn archive’s', print: null, filter: 'saturate(0.6) sepia(0.28) hue-rotate(-4deg) contrast(0.9) brightness(1.05)', grain: 0.4, colourGrain: true, paper: 0, vignette: 0.5, scene: 0 }
  },
  {
    until: 1970,
    look: {
      id: 'film',
      process: 'black-and-white film',
      print: { sensitivity: [0.25, 0.55, 0.2], curve: [0.05, 0.09, 0.16, 0.25, 0.35, 0.45, 0.55, 0.65, 0.75, 0.85, 0.93], tint: [0, 0, 0], blur: 0.3 },
      filter: '',
      grain: 0.24,
      colourGrain: false,
      paper: 0,
      vignette: 0.3,
      scene: 0
    }
  },
  {
    until: 2000,
    look: { id: 'colour', process: 'colour film', print: null, filter: 'saturate(0.82) sepia(0.16) contrast(1.04)', grain: 0.14, colourGrain: false, paper: 0, vignette: 0.2, scene: 0 }
  }
]

/** The look of the photographs of `year`, or null for today's pictures (2000 on). */
export function periodLook(year: number): PeriodLook | null {
  return LOOKS.find((l) => year < l.until)?.look ?? null
}

/** Window glass: between a dark interior and the sky it reflects, t = base + gain * fresnel. */
const DARK: [number, number, number] = [0.1, 0.12, 0.14]
const SKY: [number, number, number] = [0.5, 0.58, 0.66]
/** Windows of the model: grey panes that reflect a pale sky, frames painted white, fanlights 0.8 glass. */
const GLASS: [number, number] = [0.25, 0.5]
const FRAME: [number, number, number] = [0.9, 0.88, 0.82]
const FAN = 0.8
const FAN_BACK: [number, number, number] = [0.12, 0.13, 0.15]
/**
 * Windows in the streets of Marville's photographs: dark panes with a faint glint at a slant, in
 * frames of old paint gone grey with soot, not a clean white. The glazing bars still show against
 * the glass. Over the doors, the iron grille of the fanlight shows against a flat grey, about as
 * light as the model's glass, not against the dark glass, where it would vanish.
 */
const GLASS_OLD: [number, number] = [0.02, 0.3]
const FRAME_OLD: [number, number, number] = [0.58, 0.55, 0.48]
const FAN_OLD = 0
const FAN_BACK_OLD: [number, number, number] = [0.24, 0.27, 0.3]
/** The old windows stop with Marville's photographs; Atget's and later streets keep the model's. */
export const OLD_WINDOWS_UNTIL = 1870

type Vec3 = [number, number, number]

export interface WindowLook {
  /** The glass: base + gain * fresnel (u_paneBase, u_paneGain). */
  paneBase: Vec3
  paneGain: Vec3
  /** The light frame colour, the commonest of the frames (u_frameLight). */
  frame: Vec3
  /** How much of a fanlight's grille is glass (u_fanGlass), over what colour (u_fanBack). */
  fan: number
  fanBack: Vec3
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k
const lerp3 = (a: Vec3, b: Vec3, k: number): Vec3 => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)]

/**
 * The windows for `year` with the scene dressed by `scene` (0 to 1). Worked out here, once per
 * change, and handed to the shaders as uniforms already folded, so they spend no instruction on it.
 * Shop windows keep the model's glass: their goods should show.
 */
export function windowLook(year: number, scene: number): WindowLook {
  const k = year < OLD_WINDOWS_UNTIL ? scene : 0
  const base = lerp(GLASS[0], GLASS_OLD[0], k)
  const gain = lerp(GLASS[1], GLASS_OLD[1], k)
  return {
    paneBase: lerp3(DARK, SKY, base),
    paneGain: [(SKY[0] - DARK[0]) * gain, (SKY[1] - DARK[1]) * gain, (SKY[2] - DARK[2]) * gain],
    frame: lerp3(FRAME, FRAME_OLD, k),
    fan: lerp(FAN, FAN_OLD, k),
    fanBack: lerp3(FAN_BACK, FAN_BACK_OLD, k)
  }
}

/** The line the app shows while the look is on. */
export function periodLabel(look: PeriodLook): string {
  const walls = look.scene > 0 ? ', walls worn as in the photographs of the time' : ''
  return `Shown like ${look.process}${walls}: a display effect, not part of the data`
}

const round = (v: number) => Math.round(v * 1000) / 1000

/**
 * The print's transfer tables, one per channel: the tone curve plus the
 * paper's tint, strongest at mid-grey, clamped to 0..1.
 */
export function printTables(p: Print): [number[], number[], number[]] {
  return [0, 1, 2].map((c) =>
    p.curve.map((v) => {
      const toned = v + p.tint[c] * 4 * v * (1 - v)
      return round(Math.min(1, Math.max(0, toned)))
    })
  ) as [number[], number[], number[]]
}

/** The SVG filter for a print, with this element id. */
export function printFilter(id: string, p: Print): string {
  const [r, g, b] = p.sensitivity.map(round)
  const row = `${r} ${g} ${b} 0 0`
  const [tr, tg, tb] = printTables(p).map((t) => t.join(' '))
  return (
    `<filter id="${id}" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">` +
    `<feColorMatrix type="matrix" values="${row} ${row} ${row} 0 0 0 1 0"/>` +
    `<feComponentTransfer><feFuncR type="table" tableValues="${tr}"/><feFuncG type="table" tableValues="${tg}"/><feFuncB type="table" tableValues="${tb}"/></feComponentTransfer>` +
    `</filter>`
  )
}

/** The CSS filter for the canvas: the print's SVG filter and its blur, or the colour process's filter. */
export function canvasFilter(look: PeriodLook): string {
  if (!look.print) return look.filter
  return `url(#period-${look.id})${look.print.blur ? ` blur(${look.print.blur}px)` : ''}`
}

/**
 * Noise tiles as SVG data URLs: fine grain, grey or coloured, and the slow
 * blotches of the paper's uneven density. Built once; the grain layer moves
 * its tile a little every few frames so the grain flickers.
 */
function noise(kind: 'grey' | 'colour' | 'paper'): string {
  const matrix = {
    colour: '1.6 0 0 0 -0.3  0 1.6 0 0 -0.3  0 0 1.6 0 -0.3  0 0 0 0 0.55',
    grey: '0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  1.4 0 0 0 -0.2',
    paper: '0 0 0 0 0.24  0 0 0 0 0.17  0 0 0 0 0.1  2.2 0 0 0 -0.95'
  }[kind]
  const size = kind === 'paper' ? 900 : 180
  const turbulence = kind === 'paper' ? 'baseFrequency="0.004 0.006" numOctaves="4"' : 'baseFrequency="0.9" numOctaves="2"'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><filter id="n"><feTurbulence type="fractalNoise" ${turbulence} stitchTiles="stitch"/><feColorMatrix values="${matrix}"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

export class PeriodLayer {
  private grain: HTMLDivElement
  private paper: HTMLDivElement
  private vignette: HTMLDivElement
  private filters: SVGSVGElement
  private tiles: Partial<Record<'grey' | 'colour' | 'paper', string>> = {}
  current: PeriodLook | null = null

  constructor(private canvas: HTMLCanvasElement, after: HTMLElement) {
    this.grain = document.createElement('div')
    this.grain.className = 'period-grain'
    this.paper = document.createElement('div')
    this.paper.className = 'period-paper'
    this.vignette = document.createElement('div')
    this.vignette.className = 'period-vignette'
    for (const d of [this.grain, this.paper, this.vignette]) {
      d.setAttribute('aria-hidden', 'true')
      d.hidden = true
    }
    // The print filters, one per black-and-white process.
    this.filters = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    this.filters.setAttribute('aria-hidden', 'true')
    this.filters.setAttribute('class', 'period-filters')
    this.filters.innerHTML = LOOKS.flatMap(({ look }) => (look.print ? [printFilter(`period-${look.id}`, look.print)] : [])).join('')
    after.after(this.vignette, this.paper, this.grain, this.filters)
  }

  /** Show the look of a year, or nothing (null). */
  set(look: PeriodLook | null) {
    this.current = look
    this.canvas.style.filter = look ? canvasFilter(look) : ''
    this.grain.hidden = this.vignette.hidden = !look
    this.paper.hidden = !look?.paper
    if (!look) return
    const key = look.colourGrain ? 'colour' : 'grey'
    this.grain.style.backgroundImage = this.tiles[key] ||= noise(key)
    this.grain.style.opacity = String(look.grain)
    if (look.paper) {
      this.paper.style.backgroundImage = this.tiles.paper ||= noise('paper')
      this.paper.style.opacity = String(look.paper)
    }
    this.vignette.style.opacity = String(look.vignette)
  }
}
