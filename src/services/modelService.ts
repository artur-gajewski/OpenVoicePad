import type { ModelId, Precision, Profile, Settings, Task } from '../types'
import { deleteModelAssets, modelAssetKeys } from './modelAssetStorage'
export { modelCache } from './modelAssetStorage'

interface Model {
  id: ModelId
  name: string
  mode: string
  params: string
  repo: string
  revision: string
  size: Record<Precision, number>
}

export const models: Model[] = [
  {
    id: 'large',
    name: 'Large V3',
    mode: 'Maximum accuracy',
    params: '1.55B',
    repo: 'onnx-community/whisper-large-v3-ONNX',
    revision: '3b6257ad5e67aa523c7c07f4fea04d445eecc4a6',
    size: { q8: 1825, q4: 1222, q4f16: 980 },
  },
  {
    id: 'turbo',
    name: 'Large V3 Turbo',
    mode: 'High accuracy',
    params: '809M',
    repo: 'onnx-community/whisper-large-v3-turbo',
    revision: '360ebcde2559d60bb474678be3c1de9ef347d01a',
    size: { q8: 1085, q4: 759, q4f16: 564 },
  },
  {
    id: 'small',
    name: 'Small',
    mode: 'Balanced',
    params: '244M',
    repo: 'Xenova/whisper-small',
    revision: '2d67713f236afa48a18992566e7647f6ca848e13',
    size: { q8: 249, q4: 299, q4f16: 200 },
  },
  {
    id: 'base',
    name: 'Base',
    mode: 'Fast',
    params: '74M',
    repo: 'Xenova/whisper-base',
    revision: '64da57285918e20ea79ea5c88eed7197933abaa8',
    size: { q8: 77, q4: 143, q4f16: 83 },
  },
  {
    id: 'tiny',
    name: 'Tiny',
    mode: 'Lightweight',
    params: '39M',
    repo: 'Xenova/whisper-tiny',
    revision: '5332fcc35e32a33b86612b9a57a89be7906102b1',
    size: { q8: 41, q4: 96, q4f16: 52 },
  },
]

export const getModel = (id: ModelId) =>
  models.find((model) => model.id === id)!
export const supportsTask = (id: ModelId, task: Task) =>
  id !== 'turbo' || task === 'transcribe'
export const profileKey = ({ model, device, precision }: Profile) =>
  [model, device, precision].join('/')
export const sizeLabel = (mb: number) =>
  mb >= 1000 ? `${(mb / 1000).toFixed(2)} GB` : `${mb} MB`

export interface Hardware {
  gpu: boolean
  fp16: boolean
  capable: boolean
  mobile: boolean
  features: string[]
}

interface Adapter {
  features: Iterable<string>
  limits: { maxBufferSize: number; maxStorageBufferBindingSize: number }
  isFallbackAdapter?: boolean
  info?: { isFallbackAdapter?: boolean }
}

export async function detectHardware(browser = navigator): Promise<Hardware> {
  const { userAgentData } = browser as Navigator & {
    userAgentData?: { mobile?: boolean }
  }
  const mobile =
    userAgentData?.mobile === true ||
    /Android|iPhone|iPad|iPod|Mobile/i.test(browser.userAgent) ||
    (browser.platform === 'MacIntel' && browser.maxTouchPoints > 1)
  const hardware = {
    gpu: false,
    fp16: false,
    capable: false,
    mobile,
    features: [] as string[],
  }
  try {
    const gpu = (
      browser as Navigator & {
        gpu?: { requestAdapter(options: object): Promise<Adapter | null> }
      }
    ).gpu
    const adapter = await gpu?.requestAdapter({
      powerPreference: 'high-performance',
    })
    if (
      !adapter ||
      adapter.isFallbackAdapter ||
      adapter.info?.isFallbackAdapter
    )
      return hardware
    hardware.features = [...adapter.features].sort()
    hardware.gpu = true
    hardware.fp16 = hardware.features.includes('shader-f16')
    const memory = (browser as Navigator & { deviceMemory?: number })
      .deviceMemory
    hardware.capable =
      !mobile &&
      (memory === undefined || memory >= 8) &&
      browser.hardwareConcurrency >= 8 &&
      adapter.limits.maxBufferSize >= 256 * 1024 ** 2 &&
      adapter.limits.maxStorageBufferBindingSize >= 128 * 1024 ** 2
  } catch {
    // Lack of an adapter is handled by the WASM profile.
  }
  return hardware
}

export function chooseProfile(
  settings: Settings,
  hw: Hardware,
  modelOverride?: ModelId,
): Profile {
  const device =
    settings.device === 'wasm' ||
    !hw.gpu ||
    (settings.device === 'auto' && hw.mobile)
      ? 'wasm'
      : 'webgpu'
  const preferred = hw.mobile
    ? 'tiny'
    : device === 'webgpu' && hw.capable && settings.task === 'transcribe'
      ? 'turbo'
      : 'small'
  const model =
    modelOverride ?? (settings.model === 'auto' ? preferred : settings.model)
  const requested = settings.precision
  const precision =
    requested === 'q4f16' && (device !== 'webgpu' || !hw.fp16)
      ? device === 'webgpu'
        ? 'q4'
        : 'q8'
      : requested === 'auto'
        ? device === 'webgpu' || model === 'large' || model === 'turbo'
          ? 'q4'
          : 'q8'
        : requested
  return { model, device, precision }
}

export function fallbackProfile(profile: Profile, mobile = false): Profile {
  if (
    mobile &&
    (profile.model !== 'tiny' ||
      profile.device !== 'wasm' ||
      profile.precision !== 'q8')
  ) {
    return { model: 'tiny', device: 'wasm', precision: 'q8' }
  }
  return {
    model:
      profile.model === 'large' || profile.model === 'turbo'
        ? 'small'
        : profile.device === 'wasm' && profile.model !== 'tiny'
          ? 'tiny'
          : profile.model,
    device: 'wasm',
    precision:
      profile.device === 'wasm' &&
      profile.model === 'tiny' &&
      profile.precision === 'q8'
        ? 'q4'
        : 'q8',
  }
}

const dtypeSuffix: Record<Precision, string> = {
  q8: 'quantized',
  q4: 'q4',
  q4f16: 'q4f16',
}
export function modelFiles(profile: Profile) {
  const suffix = dtypeSuffix[profile.precision]
  return [
    'config.json',
    'generation_config.json',
    'preprocessor_config.json',
    'tokenizer.json',
    'tokenizer_config.json',
    `onnx/encoder_model_${suffix}.onnx`,
    `onnx/decoder_model_merged_${suffix}.onnx`,
  ]
}

export function modelUrl(id: ModelId, file: string) {
  const { repo, revision } = getModel(id)
  return `https://huggingface.co/${repo}/resolve/${revision}/${file}`
}

export async function cachedProfile(profile: Profile) {
  const urls = modelFiles(profile).map((file) => modelUrl(profile.model, file))
  const keys = await modelAssetKeys(urls)
  return urls.every((url) => keys.has(url))
}

export async function cachedModelInventory() {
  const complete: Record<string, boolean> = {}
  const partial = new Set<ModelId>()
  const variants = models.flatMap((model) =>
    (['q8', 'q4', 'q4f16'] as const).map((precision) => ({
      model,
      precision,
      urls: modelFiles({ model: model.id, device: 'wasm', precision }).map(
        (file) => modelUrl(model.id, file),
      ),
    })),
  )
  const keys = await modelAssetKeys([
    ...new Set(variants.flatMap((variant) => variant.urls)),
  ])
  for (const { model, precision, urls } of variants) {
    if (
      [...keys].some((key) =>
        key.startsWith(`https://huggingface.co/${model.repo}/resolve/`),
      )
    )
      partial.add(model.id)
    complete[`${model.id}/${precision}`] = urls.every((url) => keys.has(url))
  }
  return { complete, partial }
}

export async function removeModel(id: ModelId) {
  await deleteModelAssets(
    `https://huggingface.co/${getModel(id).repo}/resolve/`,
  )
}

export async function shellAvailable() {
  const worker = navigator.serviceWorker?.controller
  if (!worker) return false
  try {
    return await new Promise<boolean>((resolve) => {
      const channel = new MessageChannel()
      const finish = (available: boolean) => {
        clearTimeout(timeout)
        channel.port1.close()
        resolve(available)
      }
      const timeout = setTimeout(() => finish(false), 2000)
      channel.port1.onmessage = (event) => finish(event.data === true)
      worker.postMessage('offline-status', [channel.port2])
    })
  } catch {
    return false
  }
}
