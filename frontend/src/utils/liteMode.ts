import { useSyncExternalStore } from 'react'

// Light mode: cheaper effects and no background downloads, for phones that struggle. On by itself on a
// weak phone; the switch in Settings overrides that on this device. styles/foundations/lite.css reads data-lite.
const KEY = 'booost-lite'
const listeners = new Set<() => void>()

type Device = { cpuPerformance?: number; deviceMemory?: number; hardwareConcurrency?: number }

/** cpuPerformance goes from 1 (slowest) to 4, 0 when unknown. Without it, only browsers that report memory are judged. */
export function isWeakDevice({ cpuPerformance, deviceMemory, hardwareConcurrency }: Device): boolean {
  if (cpuPerformance) return cpuPerformance <= 2
  return deviceMemory !== undefined && (deviceMemory <= 4 || (hardwareConcurrency ?? 8) <= 4)
}

function detectLite(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const saved = localStorage.getItem(KEY)
    if (saved) return saved === 'on'
  } catch { /* private mode: judge the device */ }
  return isWeakDevice(navigator as Device)
}

let lite = detectLite()

export const isLiteMode = () => lite

export function applyLiteMode(): void {
  document.documentElement.toggleAttribute('data-lite', lite)
}

export function setLiteMode(on: boolean): void {
  lite = on
  try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* private mode: lasts this visit only */ }
  applyLiteMode()
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useLiteMode(): boolean {
  return useSyncExternalStore(subscribe, isLiteMode, isLiteMode)
}
