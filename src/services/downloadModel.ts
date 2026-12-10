import type { Profile } from '../types'
import {
  modelAssetSize,
  savedModelAsset,
  storeModelAsset,
} from './modelAssetStorage'
import { getModel, modelFiles, modelUrl } from './modelService'

export interface DownloadProgress {
  loaded: number
  total: number
  file: string
}

export async function downloadModel(
  profile: Profile,
  signal: AbortSignal,
  progress: (state: DownloadProgress) => void,
) {
  const expected = getModel(profile.model).size[profile.precision] * 1_000_000
  let loaded = 0

  for (const file of modelFiles(profile)) {
    signal.throwIfAborted()
    const url = modelUrl(profile.model, file)
    const cached = await savedModelAsset(url)
    if (cached) {
      loaded += modelAssetSize(cached)
      void cached.body?.cancel()
      continue
    }
    const response = await fetch(url, {
      signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
    if (!response.ok || response.status === 206 || !response.body) {
      throw new Error(
        `Could not download ${file} (HTTP ${response.status}). Check the connection and retry.`,
      )
    }
    const size = Number(response.headers.get('content-length')) || 0
    let reportAt = 0
    try {
      await storeModelAsset(
        url,
        response.body,
        signal,
        (length) => {
          loaded += length
          if (performance.now() - reportAt > 90) {
            progress({ loaded, total: Math.max(expected, loaded), file })
            reportAt = performance.now()
          }
        },
        size,
      )
    } catch (error) {
      signal.throwIfAborted()
      void response.body.cancel().catch(() => undefined)
      if (
        error instanceof DOMException &&
        error.name === 'QuotaExceededError'
      ) {
        throw new Error(
          `There is not enough browser storage for ${file}. Remove unused models or free disk space, then retry.`,
          { cause: error },
        )
      }
      throw new Error(
        `The browser could not save ${file}. Check available disk space and site storage, then retry.`,
        { cause: error },
      )
    }
  }
  progress({ loaded, total: loaded, file: '' })
}
