import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

type Rgb = [number, number, number]

const css = readFileSync(path.resolve("src/index.css"), "utf8")

function readTokens(selector: string): Map<string, string> {
  const start = css.indexOf(`\n${selector} {`)
  if (start < 0) throw new Error(`Missing ${selector} block in src/index.css`)
  const block = css.slice(start, css.indexOf("\n}", start))
  return new Map([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
}

/** Converts the two opaque notations used in index.css to linear sRGB. */
function toLinearRgb(value: string): Rgb {
  const hex = value.match(/^#([0-9a-f]{6})$/i)
  if (hex) {
    return [0, 2, 4].map((offset) => {
      const channel = parseInt(hex[1].slice(offset, offset + 2), 16) / 255
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
    }) as Rgb
  }
  const oklch = value.match(/^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/)
  if (!oklch) throw new Error(`Unsupported color notation: ${value}`)
  const [lightness, chroma, hue] = oklch.slice(1).map(Number)
  const a = chroma * Math.cos((hue * Math.PI) / 180)
  const b = chroma * Math.sin((hue * Math.PI) / 180)
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((channel) => Math.min(1, Math.max(0, channel))) as Rgb
}

const encode = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)
const decode = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

/** Blends in gamma-encoded sRGB, like the browser compositor. */
function blend(top: Rgb, bottom: Rgb, alpha: number): Rgb {
  return top.map((c, i) => decode(encode(c) * alpha + encode(bottom[i]) * (1 - alpha))) as Rgb
}

function contrast(first: Rgb, second: Rgb): number {
  const [a, b] = [first, second].map((c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const SURFACES = ["background", "card", "popover", "muted", "secondary"]
const TONES = ["muted-foreground", "success", "warning", "info", "destructive"]

describe.each([
  ["light", ":root"],
  ["dark", ":root.dark"],
])("%s theme tokens", (_theme, selector) => {
  const tokens = readTokens(selector)
  const color = (name: string) => {
    const value = tokens.get(name)
    if (!value) throw new Error(`Missing --${name} in ${selector}`)
    return toLinearRgb(value)
  }

  it.each(SURFACES.flatMap((s) => ["foreground", ...TONES].map((t) => [t, s])))(
    "keeps %s text readable on %s",
    (text, surface) => {
      expect(contrast(color(text), color(surface))).toBeGreaterThanOrEqual(4.5)
    }
  )

  it.each(TONES)("keeps %s text readable on a selected row", (tone) => {
    const selected = blend(color("foreground"), color("background"), 0.08)
    expect(contrast(color(tone), selected)).toBeGreaterThanOrEqual(4.5)
  })

  it.each(TONES)("keeps %s text readable on its own tint", (tone) => {
    const tint = blend(color(tone), color("background"), 0.1)
    expect(contrast(color(tone), tint)).toBeGreaterThanOrEqual(4.5)
  })

  it.each(SURFACES.flatMap((s) => ["ring", "control-border", "page-accent"].map((t) => [t, s])))(
    "keeps %s visible on %s",
    (token, surface) => {
      expect(contrast(color(token), color(surface))).toBeGreaterThanOrEqual(3)
    }
  )

  it.each(["primary", "warning", "destructive"])(
    "separates a %s meter fill from its track",
    (fill) => {
      expect(contrast(color(fill), color("meter-track"))).toBeGreaterThanOrEqual(3)
    }
  )
})
