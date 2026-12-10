import type { Profile, Recognition, Task } from '../types'
import type { WorkerRequest, WorkerResponse } from '../workers/whisper.worker'
import { profileKey } from './modelService'

export const modelLoadNoticeMs = 15_000
export const modelLoadTimeoutMs = 120_000
export const automaticTurboTimeoutMs = 30_000

type Command = WorkerRequest extends infer Request
  ? Request extends WorkerRequest
    ? Omit<Request, 'id'>
    : never
  : never
interface Pending {
  resolve(value?: Recognition): void
  reject(error: Error): void
  progress?(text: string): void
}

export class WhisperService {
  private worker?: Worker
  private nextId = 0
  private requests = new Map<number, Pending>()
  private loaded?: string

  constructor(private readonly onLost: (message: string) => void) {}

  private getWorker() {
    if (this.worker) return this.worker
    const worker = new Worker(
      new URL('../workers/whisper.worker.ts', import.meta.url),
      { type: 'module' },
    )
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
      if (data.kind === 'device-lost') {
        this.reset(data.message)
        this.onLost(data.message)
        return
      }
      const pending = this.requests.get(data.id)
      if (!pending) return
      if (data.kind === 'progress' || data.kind === 'partial') {
        pending.progress?.(data.text)
        return
      }
      this.requests.delete(data.id)
      if (data.kind === 'error') pending.reject(new Error(data.message))
      if (data.kind === 'ok') pending.resolve(data.value)
    }
    worker.onerror = () => {
      const message =
        'The transcription worker stopped. Close other tabs or try a smaller model.'
      this.reset(message)
      this.onLost(message)
    }
    this.worker = worker
    return worker
  }

  private send(
    command: Command,
    progress?: (text: string) => void,
    transfers: Transferable[] = [],
  ) {
    const worker = this.getWorker()
    const id = ++this.nextId
    return new Promise<Recognition | undefined>((resolve, reject) => {
      this.requests.set(id, { resolve, reject, progress })
      try {
        worker.postMessage({ ...command, id }, transfers)
      } catch (error) {
        this.requests.delete(id)
        reject(error)
      }
    })
  }

  async load(
    profile: Profile,
    progress: (text: string) => void,
    timeoutMs = modelLoadTimeoutMs,
  ) {
    const key = profileKey(profile)
    if (key === this.loaded) return
    this.reset()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `Model startup timed out after ${timeoutMs / 1000} seconds.`,
              ),
            ),
          timeoutMs,
        )
      })
      await Promise.race([
        this.send({ kind: 'load', profile }, progress),
        timeout,
      ])
      this.loaded = key
    } catch (error) {
      this.reset()
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  async recognize(
    pcm: Float32Array<ArrayBuffer>,
    language: string,
    task: Task,
    partial: (text: string) => void,
  ) {
    if (!this.loaded)
      throw new Error(
        'The model is no longer loaded. Load it and retry the pending audio.',
      )
    return (await this.send(
      { kind: 'recognize', pcm, language, task },
      partial,
      [pcm.buffer],
    ))!
  }

  reset(reason = 'Transcription stopped.') {
    this.worker?.terminate()
    this.worker = undefined
    this.loaded = undefined
    for (const request of this.requests.values())
      request.reject(new Error(reason))
    this.requests.clear()
  }
}
