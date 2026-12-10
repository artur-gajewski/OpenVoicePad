import { mixChannels, Resampler } from './resampler'

declare const sampleRate: number
declare class AudioWorkletProcessor {
  constructor(options?: unknown)
  readonly port: MessagePort
}
declare function registerProcessor(
  name: string,
  processor: typeof AudioWorkletProcessor,
): void

class CaptureProcessor extends AudioWorkletProcessor {
  private readonly resampler = new Resampler(sampleRate)
  private batch = new Float32Array(3200)
  private offset = 0
  private paused = true
  private gain = 1

  constructor() {
    super()
    this.port.onmessage = ({ data }) => {
      if (data.type === 'start') {
        this.gain = data.gain
        this.paused = false
      } else if (data.type === 'pause' || data.type === 'stop') {
        this.paused = true
        this.flush()
        this.port.postMessage({ type: 'flushed', id: data.id })
      }
    }
  }

  private flush() {
    if (!this.offset) return
    const pcm =
      this.offset === this.batch.length
        ? this.batch
        : this.batch.slice(0, this.offset)
    this.port.postMessage({ type: 'audio', pcm }, [pcm.buffer])
    this.batch = new Float32Array(3200)
    this.offset = 0
  }

  process(inputs: Float32Array[][]) {
    const input = inputs[0]
    if (this.paused || !input?.length) return true
    const pcm = this.resampler.push(
      mixChannels(input, input[0].length, this.gain),
    )
    for (const sample of pcm) {
      this.batch[this.offset++] = sample
      if (this.offset === this.batch.length) this.flush()
    }
    return true
  }
}

registerProcessor('openvoicepad-capture', CaptureProcessor)
