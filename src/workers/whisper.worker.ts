import {
  env,
  pipeline,
  Tensor,
  WhisperTextStreamer,
  type AutomaticSpeechRecognitionPipeline,
  type PretrainedModelOptions,
  type WhisperForConditionalGeneration,
  type WhisperTokenizer,
} from '@huggingface/transformers'
import { savedModelAsset, storeModelAsset } from '../services/modelAssetStorage'
import {
  getModel,
  modelFiles,
  modelUrl,
  profileKey,
  supportsTask,
} from '../services/modelService'
import type { Profile, Recognition, Task } from '../types'

export type WorkerRequest = (
  | { kind: 'load'; profile: Profile }
  | {
      kind: 'recognize'
      pcm: Float32Array<ArrayBuffer>
      language: string
      task: Task
    }
  | { kind: 'dispose' }
) & { id: number }

export type WorkerResponse =
  | { id: number; kind: 'ok'; value?: Recognition }
  | { id: number; kind: 'error'; message: string }
  | { id: number; kind: 'progress'; text: string }
  | { id: number; kind: 'partial'; text: string }
  | { id: 0; kind: 'device-lost'; message: string }

const worker = self as unknown as DedicatedWorkerGlobalScope
const send = (message: WorkerResponse) => worker.postMessage(message)
let transcriber: AutomaticSpeechRecognitionPipeline | undefined
let profile: Profile | undefined
let onGraphRead: ((url: string) => void) | undefined

env.allowLocalModels = false
env.useBrowserCache = false
env.useCustomCache = true
env.customCache = {
  async match(key: string) {
    const response = await savedModelAsset(key)
    const report = onGraphRead
    if (response && report && key.endsWith('.onnx')) {
      const read = response.arrayBuffer.bind(response)
      response.arrayBuffer = async () => {
        const bytes = await read()
        report(key)
        return bytes
      }
    }
    return response
  },
  async put(key: string, response: Response) {
    if (response.body)
      await storeModelAsset(
        key,
        response.body,
        new AbortController().signal,
        () => undefined,
      )
  },
} as Cache

const wasm = env.backends.onnx?.wasm
if (wasm) {
  wasm.wasmPaths = new URL('/runtime/', worker.location.origin).href
  // The transcription worker already runs off the UI thread. Avoid starting a
  // nested WASM worker pool while the runtime is initializing.
  wasm.numThreads = 1
  wasm.initTimeout = 15_000
  wasm.proxy = false
}

async function dispose() {
  const prior = transcriber
  transcriber = undefined
  profile = undefined
  await prior?.dispose()
}

async function load(next: Profile, id: number) {
  if (transcriber && profile && profileKey(profile) === profileKey(next)) return
  await dispose()
  const createPipeline = pipeline as unknown as (
    task: 'automatic-speech-recognition',
    model: string,
    options: PretrainedModelOptions,
  ) => Promise<AutomaticSpeechRecognitionPipeline>
  const model = getModel(next.model)
  const pendingGraphs = new Set(
    modelFiles(next)
      .filter((file) => file.endsWith('.onnx'))
      .map((file) => modelUrl(next.model, file)),
  )
  const total = pendingGraphs.size
  const device = next.device === 'webgpu' ? 'WebGPU' : 'WASM'
  const report = (text: string) => send({ id, kind: 'progress', text })
  report(`Reading cached model files (0/${total})`)
  onGraphRead = (url) => {
    if (!pendingGraphs.delete(url)) return
    report(
      pendingGraphs.size
        ? `Reading cached model files (${total - pendingGraphs.size}/${total})`
        : `Initializing ${device}`,
    )
  }
  try {
    // The Transformers.js progress callback uses a growing copy per block when
    // Content-Length is absent. Read cached graphs with native arrayBuffer instead.
    transcriber = await createPipeline(
      'automatic-speech-recognition',
      model.repo,
      {
        revision: model.revision,
        device: next.device,
        dtype: next.precision,
        use_external_data_format: false,
        ...(next.model === 'turbo' || next.model === 'large'
          ? { session_options: { graphOptimizationLevel: 'basic' } as const }
          : {}),
      },
    )
  } finally {
    onGraphRead = undefined
  }
  profile = next

  if (next.device === 'webgpu') {
    const gpu = env.backends.onnx?.webgpu as
      { device?: { lost: Promise<{ message?: string }> } } | undefined
    const loaded = transcriber
    void gpu?.device?.lost.then(() => {
      if (transcriber !== loaded) return
      send({
        id: 0,
        kind: 'device-lost',
        message: 'WebGPU became unavailable. Retry with WASM in AI models.',
      })
    })
  }
}

interface WhisperPrompt {
  decoder_start_token_id: number
  lang_to_id: Record<string, number>
  task_to_id: Record<Task, number>
}

async function detectLanguage(
  asr: AutomaticSpeechRecognitionPipeline,
  model: WhisperForConditionalGeneration,
  config: WhisperPrompt,
  pcm: Float32Array<ArrayBuffer>,
) {
  // Transformers.js 3.8 defaults an omitted language to English. Run Whisper's
  // language-token step explicitly, masking the other tokens for that step.
  const { input_features: features } = (await asr.processor(pcm)) as {
    input_features: Tensor
  }
  const vocabulary = Number(
    (model.config as typeof model.config & { vocab_size: number }).vocab_size,
  )
  const languageIds = new Set(Object.values(config.lang_to_id))
  const mask = Array.from({ length: vocabulary }, (_, index) => index).filter(
    (index) => !languageIds.has(index),
  )
  try {
    const output = await model.generate({
      inputs: features,
      decoder_input_ids: [config.decoder_start_token_id],
      max_new_tokens: 1,
      num_beams: 1,
      do_sample: false,
      return_timestamps: false,
      begin_suppress_tokens: mask,
    } as Parameters<WhisperForConditionalGeneration['generate']>[0])
    if (!(output instanceof Tensor))
      throw new Error(
        'Whisper did not return a language token. Choose a language manually.',
      )
    try {
      const last = Number(output.data[output.data.length - 1])
      const token = Object.entries(config.lang_to_id).find(
        ([, id]) => id === last,
      )?.[0]
      if (!token)
        throw new Error(
          'Whisper could not detect the language. Choose the source language manually.',
        )
      return token.slice(2, -2)
    } finally {
      output.dispose()
    }
  } finally {
    features.dispose()
  }
}

async function recognize({
  pcm,
  language,
  task,
  id,
}: Extract<WorkerRequest, { kind: 'recognize' }>): Promise<Recognition> {
  if (!transcriber || !profile)
    throw new Error('Load a Whisper model before transcribing.')
  if (!supportsTask(profile.model, task))
    throw new Error(
      'Large V3 Turbo cannot translate speech. Select another model.',
    )
  let partial = ''
  let last = 0
  const streamer = new WhisperTextStreamer(
    transcriber.tokenizer as WhisperTokenizer,
    {
      skip_prompt: true,
      callback_function(text) {
        partial += text
        const now = performance.now()
        if (now - last >= 120) {
          send({ id, kind: 'partial', text: partial.trim() })
          last = now
        }
      },
    },
  )
  const start = performance.now()
  const model = transcriber.model as WhisperForConditionalGeneration
  const config = model.generation_config as typeof model.generation_config &
    WhisperPrompt
  if (!config?.lang_to_id || !config.task_to_id)
    throw new Error('This model has no multilingual decoder configuration.')
  const detectedLanguage =
    language === 'auto'
      ? await detectLanguage(transcriber, model, config, pcm)
      : language
  const languageId = config.lang_to_id[`<|${detectedLanguage}|>`]
  const taskId = config.task_to_id[task]
  if (languageId === undefined || taskId === undefined)
    throw new Error('The model does not support this language or task.')
  const options = {
    decoder_input_ids: [config.decoder_start_token_id, languageId, taskId],
    task,
    return_timestamps: true as const,
    streamer,
    do_sample: false,
    num_beams: 1,
  }
  const output = await transcriber(pcm, options)
  const result = Array.isArray(output) ? output[0] : output
  return {
    text: result.text,
    chunks: result.chunks ?? [],
    detectedLanguage,
    inferenceSeconds: (performance.now() - start) / 1000,
  }
}

worker.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  try {
    let value: Recognition | undefined
    if (data.kind === 'load') await load(data.profile, data.id)
    if (data.kind === 'recognize') value = await recognize(data)
    if (data.kind === 'dispose') await dispose()
    send({ id: data.id, kind: 'ok', value })
  } catch (error) {
    send({
      id: data.id,
      kind: 'error',
      message: error instanceof Error ? error.message : String(error),
    })
  }
}
