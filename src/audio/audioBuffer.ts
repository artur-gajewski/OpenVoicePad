import type { Chunk } from '../types'
import { sampleRate } from './resampler'
import { VoiceActivity } from './vad'

interface Options {
  chunkSeconds: number
  overlap: number
  vad: boolean
  silenceThreshold: number
}

/** Cuts continuous PCM at pauses when possible and carries the overlap into the next job. */
export class AudioChunker {
  private pending: Float32Array[] = []
  private length = 0
  private position = 0
  private leading = 0
  private voiced = 0
  private silence = 0
  private firstVoiced = Infinity
  private lastVoiced = 0
  private readonly detector: VoiceActivity

  constructor(private readonly options: Options) {
    this.detector = new VoiceActivity(options.silenceThreshold)
  }

  get duration() {
    return (this.position + this.length) / sampleRate
  }

  push(pcm: Float32Array): Chunk | undefined {
    if (!pcm.length) return
    this.pending.push(pcm)
    this.length += pcm.length
    if (!this.options.vad || this.detector.check(pcm)) {
      this.firstVoiced = Math.min(this.firstVoiced, this.length - pcm.length)
      this.lastVoiced = this.length
      this.voiced += pcm.length
      this.silence = 0
    } else {
      this.silence += pcm.length
    }
    const fresh = this.length - this.leading
    const target = this.options.chunkSeconds * sampleRate
    const natural =
      fresh >= Math.max(5, this.options.chunkSeconds - 3) * sampleRate &&
      this.silence >= 0.5 * sampleRate
    const atLimit =
      fresh >= Math.min(15, this.options.chunkSeconds + 3) * sampleRate
    if (natural || atLimit || (!this.options.vad && fresh >= target))
      return this.cut(true)
  }

  flush() {
    return this.cut(false)
  }

  private cut(keepOverlap: boolean): Chunk | undefined {
    const fresh = this.length - this.leading
    if (fresh <= 0) {
      if (!keepOverlap) {
        this.position += this.leading
        this.pending = []
        this.length = this.leading = 0
      }
      return
    }

    const pcm = new Float32Array(this.length)
    let offset = 0
    for (const part of this.pending) {
      pcm.set(part, offset)
      offset += part.length
    }

    const speech =
      !this.options.vad || this.voiced >= Math.min(fresh, sampleRate * 0.15)
    const margin = Math.round(sampleRate * 0.3)
    const speechStart =
      this.firstVoiced <= this.leading + margin ? 0 : this.firstVoiced - margin
    const voicedRange: [number, number] | undefined =
      this.options.vad && speech
        ? [speechStart, Math.min(this.length, this.lastVoiced + margin)]
        : undefined
    const result = {
      pcm,
      start: this.position / sampleRate,
      overlap: this.leading / sampleRate,
      speech,
      voicedRange,
    }
    const carry =
      keepOverlap && speech
        ? Math.min(fresh, Math.round(this.options.overlap * sampleRate))
        : 0
    this.position += this.length - carry
    this.pending = carry ? [pcm.slice(-carry)] : []
    this.length = this.leading = carry
    this.voiced = this.silence = 0
    this.firstVoiced = Infinity
    this.lastVoiced = 0
    return result
  }
}
