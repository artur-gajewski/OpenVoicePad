export const sampleRate = 16000

/** Streaming, area-weighted resampling. Retains fractional samples between calls. */
export class Resampler {
  private weight = 0
  private sum = 0
  private readonly ratio: number

  constructor(from: number, to = sampleRate) {
    if (from <= 0 || to <= 0)
      throw new RangeError('Sample rates must be positive.')
    this.ratio = from / to
  }

  push(input: Float32Array) {
    if (this.ratio === 1) return new Float32Array(input)
    const output = new Float32Array(
      Math.ceil((input.length + this.weight) / this.ratio),
    )
    let index = 0
    for (const value of input) {
      let remaining = 1
      while (remaining > 1e-10) {
        const part = Math.min(remaining, this.ratio - this.weight)
        this.sum += value * part
        this.weight += part
        remaining -= part
        if (this.weight >= this.ratio - 1e-10) {
          output[index++] = this.sum / this.ratio
          this.sum = 0
          this.weight = 0
        }
      }
    }
    return output.subarray(0, index)
  }
}

export function mixChannels(
  channels: readonly Float32Array[],
  length: number,
  gain = 1,
) {
  const mono = new Float32Array(length)
  for (const channel of channels) {
    const scale = gain / channels.length
    for (let i = 0; i < length; i++) mono[i] += channel[i] * scale
  }
  for (let i = 0; i < length; i++) mono[i] = Math.max(-1, Math.min(1, mono[i]))
  return mono
}
