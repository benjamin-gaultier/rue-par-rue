import 'maplibre-gl/dist/maplibre-gl.css'
import './style.css'
import {
  AttributionControl,
  NavigationControl,
  Popup,
  ScaleControl,
  type GeoJSONSource,
  type MapGeoJSONFeature
} from 'maplibre-gl'
import { BASEMAPS, basemapForYear, YEAR_MAX } from './timeline'
import { describeBuilding, Model3D, MODEL_COLORS, MODEL_LABELS, type ModelProps } from './model3d'
import { describeListings, loadDirectories } from './directories'
import { AREA, areaCenter, inArea } from './areas'
import type { PhotoFrames } from './frames3d'
import type { City3D } from './city3d'
import type { Dressing } from './photoscene'
import type { DepthIndex } from './depth'
import { keyLabels, Walker, type Move } from './walk'
import { clampYear, formatHash, parseHash, type ViewState } from './state'
import { type Camera, cameraOf, dateLabel, histogram, inWindow, loadPhotos, type PhotoCollection, type PhotoFeature, type PhotoProps } from './photos'
import { PeriodLayer, periodLabel, periodLook } from './periodlook'
import { DRESS_NOTE, loadSceneIndex, nearestPosed, openStandIn, sceneFor, type SceneIndex, type StandIn } from './standin'
import { picturesOf, type TodayPicture } from './panoramax'
import { formatAlignment, lookTarget, parseAlignment } from './alignment'
import type { ThenNow } from './thennow'
import {
  addCadastre,
  addPanoramaxCoverage,
  addPhotos,
  BasemapSwitcher,
  createMap,
  filterPhotos,
  selectionGeometry,
  setSelection,
  styleCadastre
} from './map'
import { buildControls, buildPanel, buildTimebar, type ControlState, dismissable } from './ui'

const BASE = import.meta.env.BASE_URL
const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T

const initial = parseHash(location.hash)
const state: ViewState = { ...initial }
const controls: ControlState = { cadastre: true, photos: true, allYears: false, panoramax: false }

const map = createMap($('#map'), [initial.lon!, initial.lat!], initial.zoom!)
map.addControl(new NavigationControl({ showCompass: false }), 'top-right')
map.addControl(new AttributionControl({ compact: true }), 'bottom-right')

/** Fold the credits behind their (i) button where they would cover the controls: on phones, and while walking. */
function foldCredits(always = false) {
  if (!always && !window.matchMedia('(max-width: 720px)').matches) return
  map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')
}
map.once('idle', () => foldCredits())
map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left')

const basemaps = new BasemapSwitcher(map, BASE)
const model = new Model3D(map, BASE, 'selection-cone', AREA)
let ready = false // set once the load handler has added sources and layers
let photos: PhotoFeature[] = []
const byId = new Map<string, PhotoFeature>()
/** Photos with a full camera: the ones you can stand in (standin.ts). */
let posed: { f: PhotoFeature; camera: Camera }[] = []
const DEBUG = new URLSearchParams(location.search).has('debug')

/* ----------------------------------------------------------------- URL hash */

let hashTimer = 0
function writeHash() {
  window.clearTimeout(hashTimer)
  hashTimer = window.setTimeout(() => {
    const c = map.getCenter()
    Object.assign(state, { zoom: map.getZoom(), lat: c.lat, lon: c.lng, bearing: map.getBearing(), pitch: map.getPitch() })
    history.replaceState(null, '', formatHash(state))
  }, 250)
}

/* ------------------------------------------------------------------- year */

const timebar = buildTimebar($('#timebar'), {
  onYear: (y) => {
    stopPlaying()
    setYear(y)
  },
  onPlay: () => (playTimer ? stopPlaying() : startPlaying()),
  onAbout: () => ($('#about') as HTMLDialogElement).showModal()
})

function setYear(y: number) {
  const year = clampYear(y)
  state.year = year
  timebar.setYear(year)
  let { basemap, nearestOnly } = basemapForYear(year)
  // The Allmaps layer cannot be tilted, so the 3D view starts at the 1820 map.
  if (model.active && basemap.source.kind === 'allmaps') {
    basemap = BASEMAPS.find((b) => b.id === 'etatmajor')!
    nearestOnly = true
  }
  timebar.setBasemap(basemap, nearestOnly)
  if (ready) {
    void basemaps.show(basemap)
    model.setYear(year)
    city?.setYear(year)
    refreshFrames()
    if (!standingIn) walker.ensureFree()
    updatePeriod()
    styleCadastre(map, year, controls.cadastre)
    filterPhotos(map, year, controls.allYears)
  }
  updatePhotoStatus()
  writeHash()
}

let playTimer = 0
function startPlaying() {
  if (state.year >= YEAR_MAX) setYear(1785)
  const step = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 10 : 2
  playTimer = window.setInterval(() => {
    if (state.year >= YEAR_MAX) return stopPlaying()
    setYear(state.year + step)
  }, 220)
  timebar.setPlaying(true)
}
function stopPlaying() {
  if (!playTimer) return
  window.clearInterval(playTimer)
  playTimer = 0
  timebar.setPlaying(false)
}

/* ------------------------------------------------------------------ photos */

const panelRoot = $('#panel')
let depthIndex: DepthIndex = {}
const panel = buildPanel(
  panelRoot,
  () => select(undefined),
  (pic) => openCompare(pic),
  { has: (id) => id in depthIndex, open: (p) => void openDepth(p) },
  { has: (p) => cameraOf(p) !== null, open: (p) => void standIn(p.id) }
)

/** Photos with an AI depth map open as 3D photos (depth.ts, loaded on demand). */
async function openDepth(p: PhotoProps) {
  const entry = depthIndex[p.id]
  const f = byId.get(p.id)
  if (!entry || !f) return
  const { openDepthViewer, depthImageUrl } = await import('./depth')
  const imageUrl = depthImageUrl(BASE, f, entry)
  if (!imageUrl) return
  await openDepthViewer($('#thennow'), {
    title: p.title,
    caption: `${p.credit ?? ''} · Depth estimated by Depth Anything V2 Small from this single photograph: a parallax effect, not a measured model.`,
    imageUrl,
    depthUrl: `${BASE}data/3d/depth/${entry.depth}`,
    onClose: () => panelRoot.focus({ preventScroll: true })
  })
}
let todayAbort: AbortController | undefined
let todayPictures: TodayPicture[] = []
let compare: ThenNow | undefined

function updatePhotoStatus() {
  const visible = controls.allYears ? photos.length : photos.filter((f) => inWindow(f.properties, state.year)).length
  timebar.setPhotoCount(photos.length, visible)
}

function select(id: string | undefined, fly = false, resume?: string) {
  todayAbort?.abort()
  compare?.close()
  todayPictures = []
  state.photo = id
  state.align = undefined
  writeHash()
  const f = id ? byId.get(id) : undefined
  if (!f) {
    panel.hide()
    setSelection(map, { type: 'FeatureCollection', features: [] })
    return
  }
  const p = f.properties
  const lonlat = f.geometry.coordinates
  setSelection(map, selectionGeometry(lonlat, p.heading, p.fov))
  panel.show(p)
  if (fly) map.flyTo({ center: lonlat, zoom: Math.max(map.getZoom(), 17), speed: 1.4 })
  loadToday(p, lonlat, resume)
}

function setPhotos(data: PhotoCollection) {
  photos = data.features
  byId.clear()
  for (const f of photos) byId.set(f.properties.id, f)
  posed = photos.flatMap((f) => {
    const camera = cameraOf(f.properties)
    return camera ? [{ f, camera }] : []
  })
  ;(map.getSource('photos') as GeoJSONSource | undefined)?.setData(data as unknown as GeoJSON.FeatureCollection)
  timebar.setHistogram(histogram(photos, 1780, YEAR_MAX, 5), 5)
  updatePhotoStatus()
  updateDressings()
}

async function loadToday(p: PhotoProps, lonlat: [number, number], resume?: string) {
  todayAbort = new AbortController()
  panel.setToday({ loading: true })
  try {
    todayPictures = await picturesOf(lookTarget(lonlat, p.heading), { signal: todayAbort.signal })
    panel.setToday({ pictures: todayPictures })
    const saved = parseAlignment(resume)
    const pic = saved && todayPictures.find((x) => x.id === saved.pic)
    if (pic) openCompare(pic, saved)
  } catch (err) {
    if ((err as Error).name !== 'AbortError') panel.setToday({ error: (err as Error).message })
  }
}

/* ------------------------------------------------------------ then & now */

async function openCompare(pic: TodayPicture, saved = parseAlignment(state.align)) {
  const f = state.photo ? byId.get(state.photo) : undefined
  if (!f) return
  const { openThenNow } = await import('./thennow')
  compare?.close()
  compare = openThenNow($('#thennow'), {
    photo: f.properties,
    lonlat: f.geometry.coordinates,
    pictures: todayPictures,
    picture: pic,
    alignment: saved,
    onAlign: (a) => {
      state.align = formatAlignment(a)
      writeHash()
    },
    onClose: () => {
      compare = undefined
      state.align = undefined
      writeHash()
      panelRoot.focus({ preventScroll: true })
    }
  })
}

/* ---------------------------------------------------------------- controls */

buildControls($('#controls'), controls, (s) => {
  Object.assign(controls, s)
  styleCadastre(map, state.year, controls.cadastre)
  photoDotsVisible()
  refreshFrames()
  if (map.getLayer('panoramax-sequences'))
    map.setLayoutProperty('panoramax-sequences', 'visibility', controls.panoramax ? 'visible' : 'none')
  filterPhotos(map, state.year, controls.allYears)
  updatePhotoStatus()
})
dismissable($('#layers') as HTMLDetailsElement)
$('#about-close').addEventListener('click', () => ($('#about') as HTMLDialogElement).close())

/* ---------------------------------------------------------------------- 3D */

const btn3d = $('#btn-3d') as HTMLButtonElement
const banner3d = $('#banner-3d')
const legend3d = $('#legend-3d')
const about3d = $('#about-3d')
about3d.addEventListener('click', () => {
  const text = $('#about-3d-text')
  text.hidden = !text.hidden
  about3d.setAttribute('aria-expanded', String(!text.hidden))
})
for (const kind of ['standing', 'traced', 'reconstructed', 'later'] as const) {
  const chip = document.createElement('span')
  const sw = document.createElement('i')
  sw.style.background = MODEL_COLORS[kind]
  chip.append(sw, MODEL_LABELS[kind])
  legend3d.append(chip)
}

/* Photos as frames in the 3D streets (frames3d.ts, loaded on demand). */
const AREA_CENTER = areaCenter(AREA)
let frames: PhotoFrames | undefined
let framesModule: typeof import('./frames3d') | undefined
let thumbIndex: Record<string, string> = {}

async function ensureFrames() {
  if (frames) return
  framesModule = await import('./frames3d')
  try {
    thumbIndex = await (await fetch(`${BASE}data/3d/thumbs/index.json`)).json()
  } catch {
    thumbIndex = {}
  }
  frames = new framesModule.PhotoFrames(
    AREA_CENTER,
    (f) => {
      const thumb = thumbIndex[f.properties.id]
      if (thumb) return `${BASE}data/3d/thumbs/${thumb}`
      // The Albert-Kahn portal serves its images with CORS headers.
      if (f.properties.source === 'kahn') return f.properties.image
      return undefined
    },
    (f) => {
      const e = depthIndex[f.properties.id]
      return e ? { depth: `${BASE}data/3d/depth/${e.depth}`, image: e.image ? `${BASE}data/3d/depth/${e.image}` : undefined } : undefined
    }
  )
  map.addLayer(frames)
}

/* The detailed focus area around Notre-Dame (city3d.ts, loaded on demand). */
let city: City3D | undefined
let cityLoading: Promise<void> | undefined

function ensureCity(): Promise<void> {
  cityLoading ??= (async () => {
    try {
      const [{ City3D }, { CITY_MODULES }] = await Promise.all([import('./city3d'), import('./citymodules')])
      const modules = (
        await Promise.all(
          CITY_MODULES.map((load) =>
            load()
              .then((m) => m.default)
              .catch((err) => {
                console.warn('City module unavailable:', err)
                return undefined
              })
          )
        )
      ).filter((m): m is NonNullable<typeof m> => m !== undefined)
      const layer = new City3D(AREA_CENTER)
      layer.onFail = (reason) => {
        // Fall back to the plain blocks, and say why.
        model.setHideFocus(false)
        walker.extraBlock = undefined
        walker.skipIds = undefined
        const note = document.createElement('p')
        note.className = 'banner-3d-error'
        note.textContent = `The detailed island cannot be drawn on this device: ${reason}. Showing plain blocks instead.`
        banner3d.append(note)
      }
      await layer.load(AREA.files, modules, BASE)
      map.addLayer(layer, map.getLayer('photo-frames') ? 'photo-frames' : undefined)
      city = layer
      city.setYear(state.year)
      city.setPeriod(period.current?.scene ?? 0)
      city.setVisible(model.active)
      // The plain blocks stay until the city's shaders are compiled (City3D.ready).
      void layer.ready.then(() => model.setHideFocus(true))
      walker.extraBlock = (p) => city?.isBlocked(p, state.year) ?? false
      walker.skipIds = city.buildingIds
      city.onDress = showDressing
      updateDressings()
    } catch (err) {
      console.warn('Detailed 3D area unavailable:', err)
    }
  })()
  return cityLoading
}

function refreshFrames() {
  if (!frames || !framesModule) return
  // Standing in a photo, its own frame would hang in front of the camera.
  if (!model.active || !controls.photos || standingIn) return frames.setGroups([])
  const groups = framesModule.groupPhotos(photos, state.year, controls.allYears, AREA.bounds, undefined, (f) => f.properties.id in depthIndex)
  const c = map.getCenter()
  frames.setGroups(framesModule.nearestGroups(groups, [c.lng, c.lat], 120))
}

function photoDotsVisible() {
  const show = controls.photos && !model.active
  if (map.getLayer('photos')) map.setLayoutProperty('photos', 'visibility', show ? 'visible' : 'none')
}

function enter3D(fly = true) {
  if (!ready) return
  if (fly && (state.year < 1810 || state.year >= 1860)) setYear(1836)
  model.enter(state.year, fly)
  state.view3d = true
  banner3d.hidden = false
  btn3d.setAttribute('aria-pressed', 'true')
  document.body.classList.add('is-3d')
  map.once('idle', () => foldCredits()) // the 3D sources add their credits
  setYear(state.year) // reapply the basemap rule for 3D
  photoDotsVisible()
  city?.setVisible(true)
  void ensureCity()
  void ensureFrames().then(refreshFrames)
}

function exit3D() {
  stopWalk(false)
  model.exit()
  state.view3d = false
  banner3d.hidden = true
  btn3d.setAttribute('aria-pressed', 'false')
  document.body.classList.remove('is-3d')
  frames?.setGroups([])
  city?.setVisible(false)
  setYear(state.year)
  photoDotsVisible()
}

/* Walking at street level (walk.ts). */
const walker = new Walker(map, BASE + AREA.files.model, () => state.year)
const walkUi = $('#walk-ui')

async function startWalk(at?: [number, number], heading?: number) {
  if (!model.active) enter3D(false)
  await ensureCity() // so the river blocks the way from the first step
  const c = map.getCenter()
  const inside = inArea(AREA, c.lng, c.lat)
  // Straight after the fly-in the centre is the camera target, at the foot of
  // Notre-Dame's tower: start on the parvis instead, facing the west front.
  const [tx, ty] = AREA.camera.to
  const atTarget = Math.hypot((c.lng - tx) * 73300, (c.lat - ty) * 111200) < 40
  const here = inside && !atTarget
  if (at) await walker.start(at, heading ?? 0)
  else await walker.start(here ? [c.lng, c.lat] : AREA.walk.start, here ? map.getBearing() : AREA.walk.bearing)
  basemaps.setDimmed(true)
  walkUi.hidden = false
  document.body.classList.add('is-walking')
  foldCredits(true)
  refreshFrames()
  updatePeriod()
  updateNearby()
}

function stopWalk(rise = true) {
  if (!walker.active) return
  standing?.dispose()
  walker.stop()
  basemaps.setDimmed(false)
  walkUi.hidden = true
  document.body.classList.remove('is-walking')
  updatePeriod()
  if (rise) map.easeTo({ zoom: 18, pitch: 62, duration: 900 })
}

/* The period look while walking (periodlook.ts): a display effect. */
const period = new PeriodLayer(map.getCanvas(), map.getCanvasContainer())
const lookBtn = $('#walk-look') as HTMLButtonElement
const lookNote = $('#walk-look-note')
let periodOn = true

function updatePeriod() {
  const look = walker.active && periodOn ? periodLook(state.year) : null
  period.set(look)
  city?.setPeriod(look?.scene ?? 0)
  model.setPeriodSky((look?.scene ?? 0) > 0)
  lookBtn.setAttribute('aria-pressed', String(periodOn))
  lookNote.textContent = look ? periodLabel(look) : periodOn ? 'Today’s colours: no tint after 2000' : ''
}
lookBtn.addEventListener('click', () => {
  periodOn = !periodOn
  updatePeriod()
})

/* Standing in a photograph (standin.ts). */
let standing: StandIn | undefined
let standingIn = false
const nearBtn = $('#walk-photo') as HTMLButtonElement
let nearId: string | undefined

/* The model dressed from a posed photograph in its years (photoscene.ts). */
let sceneIndex: SceneIndex = {}
const dressNotes = [$('#dress-note'), $('#walk-dressed')]

/** The photographs that dress the model: posed, with a scene cut for their camera and patches. */
function updateDressings() {
  if (!city) return
  const url = (name: string) => `${BASE}data/3d/scenes/${name}`
  city.setDressings(
    Object.entries(sceneIndex).flatMap(([id, e]) => {
      const f = byId.get(id)
      const camera = f ? cameraOf(f.properties) : null
      if (!e.dress || !camera || !sceneFor(sceneIndex, id, camera)) return []
      return [{ id, camera, image: url(e.image), mask: url(e.mask), base: url(''), aspect: e.width / e.height, dress: e.dress }]
    })
  )
}

/** Say which photograph the model is dressed from, with its credit. */
function showDressing(d: Dressing | undefined) {
  const p = d ? byId.get(d.id)?.properties : undefined
  for (const note of dressNotes) {
    note.hidden = !p
    if (!p) continue
    const [from, to] = d!.dress.years
    const who = [p.creator, dateLabel(p)].filter(Boolean).join(', ')
    const what = note.id === 'walk-dressed' ? `${from}–${to}: dressed from one photograph` : DRESS_NOTE(from, to, who)
    note.replaceChildren(
      Object.assign(document.createElement('span'), { textContent: what }),
      Object.assign(document.createElement('small'), { textContent: [who, p.title, p.credit, p.license].filter(Boolean).join(' · ') })
    )
  }
}

/** Offer the posed photo taken near where the walker stands. */
function updateNearby(pos?: [number, number]) {
  const here = pos ?? walker.view.pos
  const near = walker.active && !standingIn ? nearestPosed(posed, here, 40) : undefined
  nearBtn.hidden = !near
  if (!near || near.f.properties.id === nearId) return
  nearId = near.f.properties.id
  const p = near.f.properties
  nearBtn.replaceChildren(
    Object.assign(document.createElement('span'), { textContent: 'Step into the photograph' }),
    Object.assign(document.createElement('small'), { textContent: [p.creator, dateLabel(p)].filter(Boolean).join(', ') + ' · ' + p.title })
  )
}
walker.onMove = (pos) => updateNearby(pos)
nearBtn.addEventListener('click', () => nearId && void standIn(nearId))

async function standIn(id: string) {
  const f = byId.get(id)
  const camera = f ? cameraOf(f.properties) : null
  if (!f || !camera || standingIn) return
  standingIn = true
  select(undefined)
  stopPlaying()
  if (f.properties.year !== undefined && f.properties.year !== state.year) setYear(f.properties.year)
  if (!walker.active) await startWalk([camera.lon, camera.lat], camera.bearing)
  document.body.classList.add('is-standing-in')
  refreshFrames()
  updateNearby()
  standing = openStandIn($('#standin'), {
    map,
    walker,
    photo: f.properties,
    camera,
    year: state.year,
    adjust: DEBUG,
    onClose: () => {
      standing = undefined
      standingIn = false
      document.body.classList.remove('is-standing-in')
      refreshFrames()
      nearId = undefined
      updateNearby()
    }
  })
}

$('#walk-3d').addEventListener('click', () => void startWalk())
$('#walk-stop').addEventListener('click', () => stopWalk())
for (const b of walkUi.querySelectorAll<HTMLButtonElement>('[data-move]')) {
  const move = b.dataset.move as Move
  const up = () => walker.press(move, false)
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    walker.press(move, true)
  })
  b.addEventListener('pointerup', up)
  b.addEventListener('pointerleave', up)
  b.addEventListener('pointercancel', up)
}
const runBtn = $('#walk-run') as HTMLButtonElement
runBtn.addEventListener('click', () => {
  walker.runLock = !walker.runLock
  runBtn.setAttribute('aria-pressed', String(walker.runLock))
})
// Name the walking keys as this keyboard prints them (Z Q S D on a French one), where the browser can tell.
void (navigator as Navigator & { keyboard?: { getLayoutMap(): Promise<{ get(code: string): string | undefined }> } }).keyboard
  ?.getLayoutMap()
  .then((layout) => {
    const keys = keyLabels(layout)
    $('#walk-keys').textContent = keys.walk
    $('#walk-keys-turn').textContent = keys.turn
  })
  .catch(() => undefined)

btn3d.addEventListener('click', () => (model.active ? exit3D() : enter3D()))

const buildingPopup = new Popup({ closeButton: true, maxWidth: '300px', className: 'building-popup' })
function showBuilding(p: ModelProps, at: [number, number]) {
  const d = describeBuilding(p)
  const box = document.createElement('div')
  const h = document.createElement('strong')
  h.textContent = d.title
  box.append(h)
  for (const line of d.lines) {
    const el = document.createElement('p')
    el.textContent = line
    box.append(el)
  }
  if (d.link) {
    const a = document.createElement('a')
    a.href = d.link.href
    a.target = '_blank'
    a.rel = 'noopener'
    a.textContent = d.link.text
    box.append(a)
  }
  buildingPopup.setLngLat(at).setDOMContent(box).addTo(map)
  // Who lived or kept shop there, once the directories have loaded.
  const id = p.part_of ?? (p as { id?: string }).id
  void loadDirectories(BASE + AREA.files.directories).then((dirs) => {
    const card = dirs && describeListings(dirs, id)
    if (!card || !box.isConnected) return
    const section = document.createElement('div')
    section.className = 'building-listings'
    const h4 = document.createElement('p')
    h4.className = 'building-listings-title'
    h4.textContent = card.heading
    const ul = document.createElement('ul')
    for (const row of card.rows) {
      const li = document.createElement('li')
      const a = document.createElement('a')
      a.href = row.href
      a.target = '_blank'
      a.rel = 'noopener'
      a.textContent = row.text
      li.append(a)
      ul.append(li)
    }
    if (card.more) {
      const li = document.createElement('li')
      li.textContent = `and ${card.more} more`
      ul.append(li)
    }
    const credit = document.createElement('p')
    credit.className = 'building-listings-credit'
    credit.textContent = card.credit
    section.append(h4, ul, credit)
    box.append(section)
  })
}
$('#exit-3d').addEventListener('click', exit3D)

/* --------------------------------------------------------------------- boot */

timebar.setYear(state.year)
timebar.setBasemap(basemapForYear(state.year).basemap, basemapForYear(state.year).nearestOnly)

void loadSceneIndex(BASE).then((index) => {
  sceneIndex = index
  updateDressings()
})

const depthReady = import('./depth')
  .then(async ({ loadDepthIndex }) => {
    depthIndex = await loadDepthIndex(BASE)
  })
  .catch(() => undefined)

map.on('load', async () => {
  addCadastre(map, BASE)
  addPanoramaxCoverage(map)
  const data = await loadPhotos(BASE)
  addPhotos(map, { type: 'FeatureCollection', features: [] })
  setPhotos(data)
  ready = true
  setYear(state.year)
  if (initial.view3d) {
    enter3D(false)
    if (initial.pitch === undefined) map.jumpTo(AREA.view)
    else map.jumpTo({ pitch: initial.pitch, bearing: initial.bearing ?? 0 })
  }

  map.on('click', 'photos', (e) => {
    const f = e.features?.[0] as MapGeoJSONFeature | undefined
    if (f) select(String(f.properties.id))
  })
  map.on('click', (e) => {
    if (!model.active || !map.getLayer('model')) return
    const framed = frames?.pick(e.point)
    if (framed) return select(framed.properties.id)
    const detailed = city?.pick(e.point)
    if (detailed) return showBuilding(detailed, [e.lngLat.lng, e.lngLat.lat])
    const f = map.queryRenderedFeatures(e.point, { layers: ['model'] })[0]
    if (f) showBuilding(f.properties as unknown as ModelProps, [e.lngLat.lng, e.lngLat.lat])
  })
  map.on('mouseenter', 'photos', () => (map.getCanvas().style.cursor = 'pointer'))
  map.on('mouseleave', 'photos', () => (map.getCanvas().style.cursor = ''))
  await depthReady // so a shared link's panel knows about its 3D photo
  if (initial.photo) select(initial.photo, true, initial.align)
})
map.on('moveend', () => {
  writeHash()
  if (model.active) refreshFrames()
})
if (DEBUG) {
  /** What the area costs, for the README's baseline (measure.ts, tools/baseline/README.md). */
  const measure = async (options?: import('./measure').MeasureOptions) => {
    await ensureCity()
    if (!city) throw new Error('The detailed area did not load')
    return (await import('./measure')).measure(map, city, AREA, state.year, startWalk, options)
  }
  /**
   * Put the camera at a fixed spot for the shots tool (tools/shots): walking,
   * at `height` metres (1.7 by default) and `lookUp` degrees above the horizon,
   * moved out of any building of that year, with the walk's keys held so nothing moves it.
   */
  const setCamera = async (v: { pos: [number, number]; heading: number; lookUp?: number; height?: number; year?: number }) => {
    if (v.year !== undefined && v.year !== state.year) setYear(v.year)
    if (!walker.active) await startWalk(v.pos, v.heading)
    // Step out of any building that stands there this year, as the walk would.
    const view = { pos: v.pos, heading: v.heading, lookUp: v.lookUp ?? 0, height: v.height ?? 1.7, roll: 0 }
    walker.lookFrom(view)
    walker.resume()
    walker.held = true
    walker.lookFrom({ ...view, pos: walker.view.pos })
    updatePeriod()
    return walker.view
  }
  /** Stop the clock the animations see at `seconds` (and the period grain), or let it run again with null. */
  const freeze = (seconds: number | null) => {
    document.documentElement.classList.toggle('rpr-frozen', seconds !== null)
    if (city) city.clock = seconds === null ? undefined : () => seconds
    map.triggerRepaint()
  }
  Object.assign(window, {
    rpr: { map, basemaps, state, setPhotos, select, openCompare, setYear, startWalk, city: () => city, walker, measure, standIn, standing: () => standing, period, setCamera, freeze }
  })
}

window.addEventListener('hashchange', () => {
  const next = parseHash(location.hash)
  if (next.year !== state.year) setYear(next.year)
  if (next.photo !== state.photo) select(next.photo, true)
})
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement && e.target.type !== 'range') return
  if (standingIn) return // the stand-in view has its own keys
  if (e.key === 'Escape' && walker.active && !state.photo) return stopWalk()
  if (e.key === 'Escape' && state.photo && !compare) select(undefined)
})
