/**
 * 3D prototype: the Île de la Cité as a massing model that follows the year.
 *
 * Built by `python -m rpr model3d --area cite`. Kinds of building:
 *   standing      built before 1851 and still standing (APUR footprint and height)
 *   reconstructed standing in 1836, demolished since (Vasserot parcel, estimated height)
 *   later         built after 1850, shown from its APUR construction period
 *   undated       no construction date in APUR, shown from 1851
 */

import { LngLat, type FilterSpecification, type Map as MapLibreMap } from 'maplibre-gl'
import type { Area } from './areas'

export const MODEL_COLORS = {
  standing: '#ece2cc',
  traced: '#b06a32',
  reconstructed: '#d1a96b',
  later: '#c9cdd3',
  undated: '#c9cdd3'
} as const

export const MODEL_LABELS: Record<keyof typeof MODEL_COLORS, string> = {
  standing: 'Standing in 1836, still standing',
  traced: 'Demolished, footprint traced from Vasserot’s plan',
  reconstructed: 'Demolished, built part of its parcel (Vasserot’s block atlas)',
  later: 'Built later',
  undated: 'Undated'
}

/** Which buildings exist in a given year. */
export function modelFilter(year: number): FilterSpecification {
  return [
    'any',
    ['==', ['get', 'kind'], 'standing'],
    ['all', ['==', ['get', 'kind'], 'reconstructed'], ['<', year, ['get', 'until']], ['>=', year, ['coalesce', ['get', 'from'], -10000]]],
    ['all', ['in', ['get', 'kind'], ['literal', ['later', 'undated']]], ['<=', ['get', 'from'], year]]
  ]
}

/** Same rule as modelFilter, for tests and counts. */
export function existsIn(p: { kind: string; until?: number; from?: number }, year: number): boolean {
  if (p.kind === 'standing') return true
  if (p.kind === 'reconstructed') return year < (p.until ?? Infinity) && year >= (p.from ?? -Infinity)
  return (p.from ?? Infinity) <= year
}

export interface ModelProps {
  kind: 'standing' | 'reconstructed' | 'later' | 'undated'
  height: number
  height_max?: number
  period: string
  built?: number
  source: string
  traced?: boolean
  /** The footprint is the built part of the parcel in Vasserot's block atlas. */
  atlas?: boolean
  /** How the houses of the parcel were told apart (house_lots in pipeline rpr/sources/model3d.py); absent when the parcel is one small house. */
  lots?: 'atlas' | 'doors' | 'one door' | 'rule'
  address?: string
  name?: string
  plan_url?: string
  iou?: number
  /** History of an institution (Hôtel-Dieu, archbishop's palace…), or the first popup line for buildings not standing in 1836, such as houses on bridges. */
  note?: string
  /** First year a demolished building is gone. */
  until?: number
  /** How that year is known: from a source, reasoned from one, or the model's default (pipeline rpr/sources/clearances.py). */
  until_basis?: 'dated' | 'reasoned' | 'default'
  /** The works that took the building down and the source of the year. */
  until_note?: string
  /** The back of a house cut back by a street widening: the id of the whole house, which holds its directory listings. */
  part_of?: string
}

/**
 * Last year a demolished house stands when the data gives none. The pipeline
 * writes a year on every house; this default (DEFAULT_UNTIL in
 * rpr/sources/clearances.py) is not a date from a source.
 */
export const UNDATED_UNTIL = 1860

/** What the card says about the walls between the houses of a parcel. */
export const LOTS_LINES: Record<NonNullable<ModelProps['lots']>, string> = {
  atlas: 'The houses of the parcel stand apart as the block atlas draws them',
  doors: 'The parcel is cut between its 1836 house numbers; where the party walls fall between them is reasoned',
  'one door': 'One house: the parcel had one street number in 1836',
  rule: 'Party walls guessed: no source tells these houses apart, so the parcel is cut into lots of about 9 m'
}

function demolishedLine(p: ModelProps): string {
  if (p.until === undefined || p.until_basis === undefined) return 'Standing in 1836, demolished since'
  if (p.until_basis === 'dated') return `Standing in 1836, demolished in ${p.until}`
  if (p.until_basis === 'reasoned') return `Standing in 1836, shown until ${p.until - 1}: a year reasoned from the sources`
  // No year here: the 3D view keeps some of these houses longer (landmarks.ts).
  return 'Standing in 1836, demolished since: no source gives the year'
}

/** Plain-language lines for the building popup. */
export function describeBuilding(p: ModelProps): { title: string; lines: string[]; link?: { href: string; text: string } } {
  const title =
    p.address || p.name || (p.kind === 'standing' ? 'Building standing in 1836' : p.kind === 'reconstructed' ? 'Demolished building' : 'Later building')
  const lines: string[] = []
  if (p.note) lines.push(p.note)
  else if (p.kind === 'standing') lines.push(`Built ${p.period}${p.built ? ` (${p.built})` : ''}, still standing`)
  else if (p.kind === 'reconstructed') lines.push(demolishedLine(p))
  else lines.push(`Built ${p.period}`)
  lines.push(
    p.kind === 'reconstructed'
      ? `Height: about ${Math.round(p.height)} m (estimated)`
      : `Height: ${Math.round(p.height)} m median${p.height_max ? `, ${Math.round(p.height_max)} m at the highest` : ''} (measured)`
  )
  if (p.note) lines.push(p.note)
  lines.push(p.source + (p.traced && p.iou ? ` · fit ${Math.round(p.iou * 100)}%` : ''))
  if (p.lots) lines.push(LOTS_LINES[p.lots])
  if (p.kind === 'reconstructed' && p.until_note) lines.push(p.until_note)
  const link = p.plan_url ? { href: p.plan_url, text: 'Vasserot’s plan at the Archives nationales' } : undefined
  return { title, lines, link }
}

/** A pale Paris sky with a little haze toward the horizon. */
const SKY = {
  'sky-color': '#9fbbd8',
  'horizon-color': '#e6e1d6',
  'fog-color': '#e6e1d6',
  'sky-horizon-blend': 0.6,
  'horizon-fog-blend': 0.7,
  'fog-ground-blend': 0.85,
  'atmosphere-blend': 0
}

/**
 * The sky of the period look (periodlook.ts): almost white, as on the
 * photographs of the time, whose blue-sensitive plates were overexposed
 * by the sky long before the street was exposed.
 */
const PERIOD_SKY = {
  ...SKY,
  'sky-color': '#f1efe9',
  'horizon-color': '#f4f2ed',
  'fog-color': '#e9e6df',
  'sky-horizon-blend': 0.9
}

export class Model3D {
  active = false
  private added = false
  private year = 1836
  /** Buildings drawn in detail by city3d.ts are left out of the plain blocks. */
  private hideFocus = false
  /** The pale sky of the period look. */
  private periodSky = false

  constructor(
    private map: MapLibreMap,
    private base: string,
    private beforeLayer: string,
    private area: Area
  ) {}

  enter(year: number, fly = true) {
    const map = this.map
    if (!this.added) {
      map.addSource('model', { type: 'geojson', data: this.base + this.area.files.model, attribution: 'Massing model: APUR (ODbL), Vasserot cadastre/ALPAGE (ODbL); river and bridges: IGN BD TOPO; trees, pavements, street lamps and furniture: Ville de Paris (ODbL)' })
      map.addLayer(
        {
          id: 'model',
          type: 'fill-extrusion',
          source: 'model',
          paint: {
            // Reconstructed houses vary slightly with height so neighbours read apart.
            'fill-extrusion-color': [
              'match',
              ['get', 'kind'],
              'standing', MODEL_COLORS.standing,
              'reconstructed',
              [
                'case',
                ['boolean', ['get', 'traced'], false],
                MODEL_COLORS.traced,
                ['interpolate', ['linear'], ['get', 'height'], 12, '#c79c5a', 19, '#e0c08a']
              ],
              MODEL_COLORS.later
            ],
            'fill-extrusion-height': ['get', 'height'],
            'fill-extrusion-base': 0,
            'fill-extrusion-opacity': 0.97,
            'fill-extrusion-vertical-gradient': true
          }
        },
        map.getLayer(this.beforeLayer) ? this.beforeLayer : undefined
      )
      this.added = true
    }
    map.setLayoutProperty('model', 'visibility', 'visible')
    map.setLight({ anchor: 'map', position: [1.5, 210, 35], intensity: 0.4, color: '#ffffff' })
    map.setSky(this.periodSky ? PERIOD_SKY : SKY)
    map.setMaxPitch(85)
    map.setMaxZoom(21)
    map.dragRotate.enable()
    map.touchZoomRotate.enableRotation()
    this.active = true
    this.setYear(year)
    if (fly) {
      const { from, altitude, to } = this.area.camera
      const camera = map.calculateCameraOptionsFromTo(LngLat.convert(from), altitude, LngLat.convert(to), 0)
      map.flyTo({ ...camera, duration: 2400, essential: true })
    }
  }

  setYear(year: number) {
    this.year = year
    if (!this.added) return
    const filter = modelFilter(year)
    this.map.setFilter('model', this.hideFocus ? (['all', filter, ['!=', ['get', 'focus'], true]] as FilterSpecification) : filter)
  }

  /** The pale sky of the period look, or the ordinary one. */
  setPeriodSky(on: boolean) {
    if (on === this.periodSky) return
    this.periodSky = on
    if (this.active) this.map.setSky(on ? PERIOD_SKY : SKY)
  }

  setHideFocus(hide: boolean) {
    this.hideFocus = hide
    this.setYear(this.year)
  }

  exit() {
    const map = this.map
    this.active = false
    if (this.added) map.setLayoutProperty('model', 'visibility', 'none')
    // The sky stays set: it is only visible when the map is tilted.
    map.dragRotate.disable()
    map.touchZoomRotate.disableRotation()
    map.easeTo({ pitch: 0, bearing: 0, duration: 800 })
    map.once('moveend', () => {
      if (this.active) return
      map.setMaxPitch(0)
      map.setMaxZoom(20)
    })
  }
}
