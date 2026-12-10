import { test } from 'node:test'
import assert from 'node:assert/strict'
import { InferenceQueue } from '../src/services/inferenceQueue'
import {
  chooseProfile,
  fallbackProfile,
  modelFiles,
  supportsTask,
  type Hardware,
} from '../src/services/modelService'
import { defaults } from '../src/stores/settings'
import type { ChunkRef } from '../src/types'

const ref = (id: string, start = 0): ChunkRef => ({
  id,
  start,
  sessionId: 'session',
  seconds: 5,
  overlap: 1,
  speech: true,
})

test('queued inference is FIFO with at most one running job', async () => {
  const completed: string[] = []
  const pending: number[] = []
  const queue = new InferenceQueue(
    async (job) => {
      await Promise.resolve()
      completed.push(job.id)
    },
    () => pending.push(queue.seconds),
    () => assert.fail('Unexpected inference failure'),
  )
  queue.add(ref('first'))
  queue.add(ref('second', 4))
  assert.equal(queue.length, 2)
  assert.equal(queue.seconds, 8)
  await queue.idle()
  assert.deepEqual(completed, ['first', 'second'])
  assert.deepEqual(pending, [4, 8, 4, 0])
})

test('failed and later audio remain pending for recovery', async () => {
  const attempts: string[] = []
  const failure = new Error('device lost')
  const queue = new InferenceQueue(
    async (job) => {
      attempts.push(job.id)
      throw failure
    },
    () => undefined,
    () => undefined,
  )
  queue.add(ref('failed'))
  queue.add(ref('next', 4))
  await queue.idle()
  assert.equal(queue.failure, failure)
  assert.equal(queue.length, 2)
  assert.deepEqual(attempts, ['failed'])
})

test('cancellation stops subsequent inference without dequeuing it', async () => {
  let finish!: () => void
  const queue = new InferenceQueue(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
    () => undefined,
    () => undefined,
  )
  queue.add(ref('current'))
  queue.add(ref('queued'))
  queue.stop()
  finish()
  await queue.idle()
  assert.equal(queue.length, 1)
})

test('hardware and task determine a compatible model and precision', () => {
  const capable: Hardware = {
    gpu: true,
    fp16: true,
    capable: true,
    features: ['shader-f16'],
  }
  const limited: Hardware = {
    gpu: false,
    fp16: false,
    capable: false,
    features: [],
  }
  assert.deepEqual(chooseProfile(defaults, capable), {
    model: 'turbo',
    device: 'webgpu',
    precision: 'q4',
  })
  assert.equal(
    chooseProfile({ ...defaults, task: 'translate' }, capable).model,
    'small',
  )
  assert.equal(supportsTask('turbo', 'translate'), false)
  assert.equal(supportsTask('large', 'translate'), true)
  assert.deepEqual(
    chooseProfile({ ...defaults, precision: 'q4f16' }, limited),
    { model: 'small', device: 'wasm', precision: 'q8' },
  )
  assert.deepEqual(
    fallbackProfile({ model: 'large', device: 'webgpu', precision: 'q4' }),
    { model: 'small', device: 'wasm', precision: 'q8' },
  )
  assert.ok(
    modelFiles(chooseProfile(defaults, limited)).includes(
      'onnx/decoder_model_merged_quantized.onnx',
    ),
  )
})
