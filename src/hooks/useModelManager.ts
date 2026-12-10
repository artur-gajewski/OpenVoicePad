import { useCallback, useEffect, useRef, useState } from 'react'
import { downloadModel, type DownloadProgress } from '../services/downloadModel'
import {
  cachedModelInventory,
  cachedProfile,
  chooseProfile,
  detectHardware,
  fallbackProfile,
  getModel,
  profileKey,
  removeModel,
  shellAvailable,
  sizeLabel,
  type Hardware,
} from '../services/modelService'
import {
  automaticTurboTimeoutMs,
  modelLoadNoticeMs,
  WhisperService,
} from '../services/whisperService'
import type { ModelId, Profile, Settings } from '../types'

const initialHardware: Hardware = {
  gpu: false,
  fp16: false,
  capable: false,
  mobile: false,
  features: [],
}
const automaticModelKey = 'openvoicepad.automatic-wasm-model'
type AutomaticWasmModel = 'small' | 'base' | 'tiny'

function readAutomaticWasmModel(): AutomaticWasmModel | undefined {
  try {
    const model = localStorage.getItem(automaticModelKey)
    if (model === 'small' || model === 'base' || model === 'tiny') return model
  } catch {
    // The automatic choice also works when preferences cannot be persisted.
  }
}

export function useModelManager(
  settings: Settings,
  notify: (message: string) => void,
) {
  const [hardware, setHardware] = useState(initialHardware)
  const [detecting, setDetecting] = useState(true)
  const [loaded, setLoaded] = useState<Profile>()
  const [cache, setCache] = useState<Record<string, boolean>>({})
  const [cachedFiles, setCachedFiles] = useState(new Set<ModelId>())
  const [offline, setOffline] = useState(false)
  const [loading, setLoading] = useState('')
  const [slowLoad, setSlowLoad] = useState(false)
  const [progress, setProgress] = useState<DownloadProgress>()
  const [fallback, setFallback] = useState<Profile>()
  const [busy, setBusy] = useState<Profile>()
  const [automaticWasmModel, setAutomaticWasmModel] = useState(
    readAutomaticWasmModel,
  )
  const controller = useRef<AbortController | null>(null)
  const [service] = useState(
    () =>
      new WhisperService((message) => {
        setLoaded(undefined)
        notify(message)
      }),
  )
  const preferred = chooseProfile(settings, hardware)
  const useAutomaticFallback =
    settings.model === 'auto' &&
    settings.device === 'auto' &&
    settings.precision === 'auto' &&
    settings.language !== 'yue' &&
    preferred.model === 'turbo'
  const profile: Profile =
    useAutomaticFallback && automaticWasmModel
      ? { model: automaticWasmModel, device: 'wasm', precision: 'q8' }
      : preferred

  const refresh = useCallback(async () => {
    const { complete, partial } = await cachedModelInventory()
    setCache(complete)
    setCachedFiles(partial)
    setOffline(await shellAvailable())
  }, [])

  useEffect(() => {
    void detectHardware().then((result) => {
      setHardware(result)
      setDetecting(false)
    })
    void refresh()
    const update = () => {
      void refresh()
    }
    navigator.serviceWorker?.addEventListener('controllerchange', update)
    window.addEventListener('focus', update)
    return () => {
      navigator.serviceWorker?.removeEventListener('controllerchange', update)
      window.removeEventListener('focus', update)
    }
  }, [refresh])

  async function prepare(
    next: Profile,
    load = true,
    forNewSession = false,
  ): Promise<Profile | undefined> {
    if (controller.current) return
    const abort = new AbortController()
    controller.current = abort
    setFallback(undefined)
    const canSwitch =
      forNewSession &&
      useAutomaticFallback &&
      next.model === 'turbo' &&
      next.device === 'webgpu'
    let active = next
    let initializing = false

    async function attempt(candidate: Profile, timeoutMs?: number) {
      active = candidate
      initializing = false
      setBusy(candidate)
      setLoading('')
      setProgress(undefined)
      if (
        !detecting &&
        candidate.device === 'webgpu' &&
        (!hardware.gpu || (candidate.precision === 'q4f16' && !hardware.fp16))
      ) {
        throw new Error(
          'The saved WebGPU profile is unavailable on this device.',
        )
      }
      if (!(await cachedProfile(candidate))) {
        abort.signal.throwIfAborted()
        const model = getModel(candidate.model)
        const size = model.size[candidate.precision]
        if (
          size >= 200 &&
          !window.confirm(
            `Download Whisper ${model.name}? The model files use about ${sizeLabel(size)} of local storage.`,
          )
        )
          return
        const storage = await navigator.storage?.estimate?.()
        if (
          storage?.quota !== undefined &&
          storage.usage !== undefined &&
          storage.quota - storage.usage < size * 1_000_000 * 0.1
        ) {
          throw new Error(
            'Local storage is nearly full. Remove an unused model or free browser storage and retry.',
          )
        }
        setLoading('Downloading model files')
        await downloadModel(candidate, abort.signal, setProgress)
        void navigator.storage?.persist?.().catch(() => undefined)
      }
      if (load) {
        abort.signal.throwIfAborted()
        initializing = true
        setProgress(undefined)
        setLoading('Initializing inference')
        if (!loaded || profileKey(loaded) !== profileKey(candidate))
          setLoaded(undefined)
        const timer = setTimeout(() => setSlowLoad(true), modelLoadNoticeMs)
        try {
          await service.load(candidate, setLoading, timeoutMs)
          abort.signal.throwIfAborted()
          setLoaded(candidate)
        } finally {
          clearTimeout(timer)
          setSlowLoad(false)
        }
      }
      return candidate
    }

    try {
      try {
        return await attempt(
          next,
          canSwitch ? automaticTurboTimeoutMs : undefined,
        )
      } catch (error) {
        if (!canSwitch || !initializing || abort.signal.aborted) throw error
        let model: AutomaticWasmModel = 'base'
        for (const candidate of ['small', 'base', 'tiny'] as const) {
          if (
            await cachedProfile({
              model: candidate,
              device: 'wasm',
              precision: 'q8',
            })
          ) {
            model = candidate
            break
          }
        }
        abort.signal.throwIfAborted()
        notify(
          `Large V3 Turbo could not start on WebGPU. Preparing Whisper ${getModel(model).name} on WASM before the session starts.`,
        )
        const prepared = await attempt({
          model,
          device: 'wasm',
          precision: 'q8',
        })
        if (prepared) {
          setAutomaticWasmModel(model)
          try {
            localStorage.setItem(automaticModelKey, model)
          } catch {
            /* Session-only preference. */
          }
          notify(
            `Using Whisper ${getModel(model).name} on WASM because Large V3 Turbo could not start.`,
          )
        }
        return prepared
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        const detail = error instanceof Error ? error.message : String(error)
        setFallback(fallbackProfile(active, hardware.mobile))
        notify(
          `Could not prepare Whisper ${getModel(active.model).name}. ${detail} Retry or choose the suggested WASM model.`,
        )
      }
    } finally {
      setSlowLoad(false)
      controller.current = null
      setBusy(undefined)
      setProgress(undefined)
      setLoading('')
      void refresh()
    }
  }

  function cancel(suggestFallback = false) {
    controller.current?.abort()
    if (suggestFallback && busy)
      setFallback(fallbackProfile(busy, hardware.mobile))
    if (controller.current && loading !== 'Downloading model files') {
      service.reset()
      setLoaded(undefined)
    }
  }

  async function remove(id: ModelId) {
    if (controller.current) return
    if (loaded?.model === id) {
      service.reset()
      setLoaded(undefined)
    }
    try {
      await removeModel(id)
      await refresh()
    } catch {
      notify(
        'Could not remove the cached model. Check browser storage and retry.',
      )
    }
  }

  function unload() {
    service.reset()
    setLoaded(undefined)
  }

  function resetAutomaticModel() {
    setAutomaticWasmModel(undefined)
    try {
      localStorage.removeItem(automaticModelKey)
    } catch {
      /* Preferences are unavailable. */
    }
  }

  return {
    hardware,
    detecting,
    profile,
    loaded,
    cache,
    cachedFiles,
    offline,
    refresh,
    loading,
    slowLoad,
    progress,
    busy,
    fallback,
    prepare,
    cancel,
    remove,
    unload,
    resetAutomaticModel,
    service,
    isCached: (item: Profile) =>
      Boolean(cache[`${item.model}/${item.precision}`]),
  }
}

export type ModelManager = ReturnType<typeof useModelManager>
