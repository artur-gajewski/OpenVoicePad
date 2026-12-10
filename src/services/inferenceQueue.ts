import type { ChunkRef } from '../types'

export class InferenceQueue {
  private jobs: ChunkRef[] = []
  private running?: Promise<void>
  private stopped = false
  private pendingSeconds = 0
  failure?: unknown

  constructor(
    private readonly process: (job: ChunkRef) => Promise<void>,
    private readonly update: () => void,
    private readonly onFailure: (error: unknown) => void,
  ) {}

  get length() {
    return this.jobs.length
  }
  get seconds() {
    return this.pendingSeconds
  }

  add(job: ChunkRef) {
    this.jobs.push(job)
    this.pendingSeconds += job.seconds - job.overlap
    this.update()
    this.start()
  }

  private start() {
    if (this.running || this.stopped || this.failure || !this.jobs.length)
      return
    this.running = this.drain().finally(() => {
      this.running = undefined
      this.start()
    })
  }

  private async drain() {
    while (!this.stopped && this.jobs.length) {
      const next = this.jobs[0]
      try {
        await this.process(next)
      } catch (error) {
        if (this.stopped) return
        this.failure = error
        this.onFailure(error)
        return
      }
      this.jobs.shift()
      this.pendingSeconds = Math.max(
        0,
        this.pendingSeconds - next.seconds + next.overlap,
      )
      this.update()
    }
  }

  async idle() {
    while (this.running) await this.running
  }

  stop() {
    this.stopped = true
  }
}
