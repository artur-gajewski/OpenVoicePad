import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  modelLoadTimeoutMs,
  WhisperService,
} from '../src/services/whisperService'
import type {
  WorkerRequest,
  WorkerResponse,
} from '../src/workers/whisper.worker'
import type { Profile } from '../src/types'

test('model loading reports progress, times out a stalled worker, and can retry', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  const workers: TestWorker[] = []

  class TestWorker {
    onmessage?: (event: { data: WorkerResponse }) => void
    request?: WorkerRequest
    terminated = false

    constructor() {
      workers.push(this)
    }
    postMessage(request: WorkerRequest) {
      this.request = request
    }
    terminate() {
      this.terminated = true
    }
  }

  Object.defineProperty(globalThis, 'Worker', {
    value: TestWorker,
    configurable: true,
  })
  context.after(() => {
    if (original) Object.defineProperty(globalThis, 'Worker', original)
    else Reflect.deleteProperty(globalThis, 'Worker')
  })

  const service = new WhisperService((message) => assert.fail(message))
  const turbo: Profile = { model: 'turbo', device: 'webgpu', precision: 'q4' }
  const stages: string[] = []
  const pending = service.load(turbo, (stage) => stages.push(stage))
  const worker = workers[0]
  worker.onmessage?.({
    data: {
      id: worker.request!.id,
      kind: 'progress',
      text: 'Initializing WebGPU',
    },
  })
  assert.deepEqual(stages, ['Initializing WebGPU'])
  const timeout = assert.rejects(pending, /startup timed out/)
  context.mock.timers.tick(modelLoadTimeoutMs)
  await timeout
  assert.equal(worker.terminated, true)

  const fallback: Profile = { model: 'small', device: 'wasm', precision: 'q8' }
  const retry = service.load(fallback, (stage) => stages.push(stage))
  const replacement = workers[1]
  assert.deepEqual(replacement.request, {
    id: 2,
    kind: 'load',
    profile: fallback,
  })
  replacement.onmessage?.({ data: { id: replacement.request!.id, kind: 'ok' } })
  await retry
  await service.load(fallback, (stage) => stages.push(stage))
  assert.equal(workers.length, 2)
  service.reset()
})
