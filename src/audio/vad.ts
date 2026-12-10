export function rms(samples: Float32Array) {
  let sum = 0
  for (const value of samples) sum += value * value
  return samples.length ? Math.sqrt(sum / samples.length) : 0
}

export class VoiceActivity {
  private noise = 0.001

  constructor(private readonly threshold: number) {}

  check(samples: Float32Array) {
    const level = rms(samples)
    const speech = level >= Math.max(this.threshold, this.noise * 3)
    if (!speech)
      this.noise += (Math.min(level, this.threshold / 2) - this.noise) * 0.1
    return speech
  }
}
