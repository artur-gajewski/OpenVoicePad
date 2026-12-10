export type ModelId = 'large' | 'turbo' | 'small' | 'base' | 'tiny'
export type Device = 'webgpu' | 'wasm'
export type Precision = 'q8' | 'q4' | 'q4f16'
export type Task = 'transcribe' | 'translate'
export type ExportFormat = 'txt' | 'md' | 'json' | 'srt' | 'vtt'

export interface Profile {
  model: ModelId
  device: Device
  precision: Precision
}

export interface Segment {
  id: string
  start: number
  end: number
  text: string
  paragraph: boolean
  lineBreak?: boolean
}

export interface Session {
  id: string
  title: string
  created: string
  updated: string
  duration: number
  language: string
  detectedLanguage?: string
  task: Task
  profile: Profile
  source: 'microphone' | 'file'
  state: 'unfinished' | 'complete'
  segments: Segment[]
  tags: string[]
  retainAudio: boolean
  paragraphs: boolean
  paragraphSilence: number
}

export interface Settings {
  model: ModelId | 'auto'
  device: Device | 'auto'
  precision: Precision | 'auto'
  language: string
  task: Task
  microphone: string
  sensitivity: number
  noiseSuppression: boolean
  vad: boolean
  silenceThreshold: number
  chunkSeconds: number
  overlap: number
  retainAudio: boolean
  timestamps: boolean
  paragraphs: boolean
  paragraphSilence: number
  autoScroll: boolean
  autosave: boolean
  exportFormat: ExportFormat
  theme: 'dark' | 'light' | 'system'
  fontSize: number
  density: 'compact' | 'comfortable'
  lastSummary?: SummaryPreferences
}

export interface SummaryPreferences {
  model: string
  prompt: string
}

export interface Chunk {
  start: number
  overlap: number
  pcm: Float32Array<ArrayBuffer>
  speech: boolean
  voicedRange?: [number, number]
}

export interface ChunkRef {
  id: string
  sessionId: string
  start: number
  overlap: number
  seconds: number
  speech: boolean
  voicedRange?: [number, number]
}

export interface AudioJob extends ChunkRef {
  pcm: Float32Array<ArrayBuffer>
}

export interface Recognition {
  text: string
  chunks: { text: string; timestamp: [number, number | null] }[]
  inferenceSeconds: number
  detectedLanguage?: string
}
