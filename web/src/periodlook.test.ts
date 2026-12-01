import { describe, expect, it } from 'vitest'
import { canvasFilter, OLD_WINDOWS_UNTIL, periodLabel, periodLook, printFilter, printTables, windowLook } from './periodlook'

describe('periodLook', () => {
  it('follows the photographs of each period', () => {
    expect(periodLook(1836)?.id).toBe('early')
    expect(periodLook(1865)?.id).toBe('albumen')
    expect(periodLook(1898)?.id).toBe('silver')
    expect(periodLook(1914)?.id).toBe('autochrome')
    expect(periodLook(1949)?.id).toBe('film')
    expect(periodLook(1985)?.id).toBe('colour')
  })

  it('changes at the boundaries', () => {
    expect(periodLook(1889)?.id).toBe('albumen')
    expect(periodLook(1890)?.id).toBe('silver')
    expect(periodLook(1907)?.id).toBe('autochrome')
  })

  it('leaves today alone', () => {
    expect(periodLook(2000)).toBeNull()
    expect(periodLook(2026)).toBeNull()
  })

  it('only the autochromes have colour grain', () => {
    expect(periodLook(1914)?.colourGrain).toBe(true)
    expect(periodLook(1865)?.colourGrain).toBe(false)
  })

  it('says it is a display effect, and when the walls are worn', () => {
    expect(periodLabel(periodLook(1865)!)).toBe('Shown like albumen prints, as Marville’s, walls worn as in the photographs of the time: a display effect, not part of the data')
    expect(periodLabel(periodLook(1949)!)).toBe('Shown like black-and-white film: a display effect, not part of the data')
  })

  it('prints black and white up to film, and leaves colour to CSS', () => {
    for (const y of [1836, 1865, 1898, 1949]) expect(periodLook(y)!.print).not.toBeNull()
    for (const y of [1914, 1985]) {
      const look = periodLook(y)!
      expect(look.print).toBeNull()
      expect(look.scene).toBe(0)
      expect(canvasFilter(look)).toBe(look.filter)
    }
  })

  it('dresses the scene only for the photographs of the 19th century', () => {
    expect(periodLook(1865)!.scene).toBe(1)
    expect(periodLook(1898)!.scene).toBeGreaterThan(0)
    expect(periodLook(1949)!.scene).toBe(0)
  })

  it('sees colours as the plate saw them, in proportions that keep white white', () => {
    for (const y of [1836, 1865, 1898, 1949]) {
      const s = periodLook(y)!.print!.sensitivity
      expect(s[0] + s[1] + s[2]).toBeCloseTo(1, 6)
    }
    const albumen = periodLook(1865)!.print!.sensitivity
    expect(albumen[2]).toBeGreaterThan(albumen[0]) // blue-sensitive collodion
  })

  it('keeps the tone curve rising, with soft blacks and whites', () => {
    for (const y of [1836, 1865, 1898, 1949]) {
      const c = periodLook(y)!.print!.curve
      expect(c).toHaveLength(11)
      for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThan(c[i - 1])
      expect(c[0]).toBeGreaterThan(0)
      expect(c[10]).toBeLessThan(1)
    }
  })

  it('tints the mid-tones warm and leaves the ends alone', () => {
    const [r, g, b] = printTables({ sensitivity: [0, 0, 1], curve: [0, 0.5, 1], tint: [0.04, 0, -0.06], blur: 0 })
    expect(r).toEqual([0, 0.54, 1])
    expect(g).toEqual([0, 0.5, 1])
    expect(b).toEqual([0, 0.44, 1])
  })

  it('clamps the tables to 0..1', () => {
    const [r, , b] = printTables({ sensitivity: [0, 0, 1], curve: [0.98, 0.5], tint: [0.5, 0, -0.9], blur: 0 })
    expect(Math.max(...r)).toBeLessThanOrEqual(1)
    expect(Math.min(...b)).toBeGreaterThanOrEqual(0)
  })

  it('builds the SVG filter and the canvas filter that uses it', () => {
    const look = periodLook(1865)!
    const svg = printFilter('period-albumen', look.print!)
    expect(svg).toContain('id="period-albumen"')
    expect(svg).toContain('values="0.1 0.3 0.6 0 0 0.1 0.3 0.6 0 0 0.1 0.3 0.6 0 0 0 0 0 1 0"')
    expect(svg).toContain(`feFuncG type="table" tableValues="${printTables(look.print!)[1].join(' ')}"`)
    expect(canvasFilter(look)).toBe('url(#period-albumen) blur(0.5px)')
  })
})

describe('windowLook', () => {
  it('keeps the model windows without the look, and from Atget on', () => {
    const model = windowLook(1836, 0)
    expect(model.glass).toEqual([0.25, 0.5])
    expect(model.frame).toEqual([0.9, 0.88, 0.82])
    expect(windowLook(1900, 0.8)).toEqual(model)
    expect(windowLook(OLD_WINDOWS_UNTIL, 1)).toEqual(model)
  })

  it('turns the panes of the old streets into dark holes in greyed frames', () => {
    const old = windowLook(1836, 1)
    expect(old.glass[0]).toBeLessThan(0)
    expect(old.glass[0] + old.glass[1]).toBeLessThan(0.25)
    expect(Math.max(...old.frame)).toBeLessThan(0.75)
    expect(windowLook(1865, 0.5).glass[0]).toBeCloseTo((0.25 + old.glass[0]) / 2)
  })
})
