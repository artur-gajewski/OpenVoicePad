import type { Settings } from '../types'

const key = 'openvoicepad.settings'

export const defaults: Settings = {
  model: 'auto',
  device: 'auto',
  precision: 'auto',
  language: 'auto',
  task: 'transcribe',
  microphone: '',
  sensitivity: 1,
  noiseSuppression: true,
  vad: true,
  silenceThreshold: 0.008,
  chunkSeconds: 8,
  overlap: 1.2,
  retainAudio: false,
  timestamps: true,
  paragraphs: true,
  paragraphSilence: 2,
  autoScroll: true,
  autosave: true,
  exportFormat: 'txt',
  theme: 'dark',
  fontSize: 20,
  density: 'comfortable',
}

export function readSettings(): Settings {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(key) ?? '{}') }
  } catch {
    return defaults
  }
}

export function persistSettings(settings: Settings) {
  localStorage.setItem(key, JSON.stringify(settings))
}

export function clearSettings() {
  localStorage.removeItem(key)
}
