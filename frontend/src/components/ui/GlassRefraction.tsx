import { useEffect, useId, useRef, useState, type RefObject } from 'react'
import { useLiteMode } from '../../utils/liteMode'

/**
 * Liquid glass refraction for an existing element (the dock): an SVG displacement
 * filter bends what is behind the element near its edges and splits the colour channels slightly, the
 * way thick glass does. The element keeps its own markup; this only adds the filter and marks it
 * `.is-refracting`, which switches its CSS from the frosted material to the clear one (components/glass.css).
 *
 * Light mode (utils/liteMode) bends all colours together, one pass instead of three.
 *
 * Only Chromium applies SVG filters in backdrop-filter. Safari (iOS) and Firefox keep the frosted material.
 */
function supportsRefraction(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  const agent = navigator.userAgent
  const webkit = /Safari/.test(agent) && !/Chrome|Chromium|Android/.test(agent)
  if (webkit || /Firefox/.test(agent)) return false
  const probe = document.createElement('div')
  probe.style.backdropFilter = 'url(#glass-probe)'
  return probe.style.backdropFilter !== ''
}

interface GlassRefractionProps {
  target: RefObject<HTMLElement | null>
  /** Width of the bending rim, as a share of the shorter side. */
  borderWidth?: number
  /** Grey level of the flat middle of the map: 50 leaves the centre undisplaced. */
  brightness?: number
  /** How flat the middle stays: 1 keeps the centre perfectly clear. */
  opacity?: number
  /** Softness of the transition from the bending rim to the clear middle, in px. */
  blur?: number
  /** Final smoothing of the refracted image, in px. */
  displace?: number
  /** Strength of the bend, in px; the colour offsets split red, green and blue apart. */
  distortionScale?: number
  redOffset?: number
  greenOffset?: number
  blueOffset?: number
}

function displacementMap(width: number, height: number, radius: number, p: Required<Omit<GlassRefractionProps, 'target'>>, ids: { red: string; blue: string; soft: string }): string {
  const edge = Math.min(width, height) * (p.borderWidth * 0.5)
  const svg = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="${ids.red}" x1="100%" y1="0%" x2="0%" y2="0%"><stop offset="0%" stop-color="#0000"/><stop offset="100%" stop-color="red"/></linearGradient>
      <linearGradient id="${ids.blue}" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#0000"/><stop offset="100%" stop-color="blue"/></linearGradient>
      <filter id="${ids.soft}" filterUnits="userSpaceOnUse" x="0" y="0" width="${width}" height="${height}" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${p.blur}"/></filter>
    </defs>
    <rect x="0" y="0" width="${width}" height="${height}" fill="black"/>
    <rect x="0" y="0" width="${width}" height="${height}" rx="${radius}" fill="url(#${ids.red})"/>
    <rect x="0" y="0" width="${width}" height="${height}" rx="${radius}" fill="url(#${ids.blue})" style="mix-blend-mode: difference"/>
    <rect x="${edge}" y="${edge}" width="${width - edge * 2}" height="${height - edge * 2}" rx="${radius}" fill="hsl(0 0% ${p.brightness}% / ${p.opacity})" filter="url(#${ids.soft})"/>
  </svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

export default function GlassRefraction({
  target,
  borderWidth = 0.07,
  brightness = 50,
  opacity = 0.93,
  blur = 11,
  displace = 1.2,
  distortionScale = -120,
  redOffset = 0,
  greenOffset = 3,
  blueOffset = 6,
}: GlassRefractionProps) {
  const id = `glass-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const imageRef = useRef<SVGFEImageElement>(null)
  const [enabled] = useState(supportsRefraction)
  const lite = useLiteMode()

  useEffect(() => {
    const element = target.current
    if (!element || !enabled) return
    const params = { borderWidth, brightness, opacity, blur, displace, distortionScale, redOffset, greenOffset, blueOffset }
    const ids = { red: `${id}-red`, blue: `${id}-blue`, soft: `${id}-soft` }
    // The map follows the element's size and corner radius, so a resized dock bends at its real edges.
    const update = () => {
      const width = element.offsetWidth
      const height = element.offsetHeight
      if (!width || !height) return
      const radius = Math.min(parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0, height / 2, width / 2)
      imageRef.current?.setAttribute('href', displacementMap(width, height, radius, params, ids))
    }
    update()
    element.style.setProperty('--glass-refraction', `url(#${id})`)
    element.classList.add('is-refracting')
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => {
      observer.disconnect()
      element.classList.remove('is-refracting')
      element.style.removeProperty('--glass-refraction')
    }
  }, [target, enabled, id, borderWidth, brightness, opacity, blur, displace, distortionScale, redOffset, greenOffset, blueOffset])

  if (!enabled) return null
  const channel = (scale: number, matrix: string, result: string) => (
    <>
      <feDisplacementMap in="SourceGraphic" in2="map" scale={scale} xChannelSelector="R" yChannelSelector="G" result={`${result}-moved`} />
      <feColorMatrix in={`${result}-moved`} type="matrix" values={matrix} result={result} />
    </>
  )
  return (
    <svg className="glass-refraction-defs" aria-hidden="true" focusable="false">
      <defs>
        <filter id={id} colorInterpolationFilters="sRGB" x="0%" y="0%" width="100%" height="100%">
          <feImage ref={imageRef} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="map" />
          {lite ? <feDisplacementMap in="SourceGraphic" in2="map" scale={distortionScale} xChannelSelector="R" yChannelSelector="G" /> : <>
          {channel(distortionScale + redOffset, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', 'red')}
          {channel(distortionScale + greenOffset, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', 'green')}
          {channel(distortionScale + blueOffset, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0', 'blue')}
          <feBlend in="red" in2="green" mode="screen" result="rg" />
          <feBlend in="rg" in2="blue" mode="screen" result="output" />
          <feGaussianBlur in="output" stdDeviation={displace} />
          </>}
        </filter>
      </defs>
    </svg>
  )
}
