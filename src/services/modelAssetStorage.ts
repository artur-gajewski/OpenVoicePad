export const modelCache = 'openvoicepad-models-v1'
const rootName = 'openvoicepad-models'
const bytesHeader = 'x-openvoicepad-bytes'

async function openRoot() {
  if (typeof navigator === 'undefined') return undefined
  return navigator.storage?.getDirectory?.().catch(() => undefined)
}

function modelPath(url: string) {
  const match =
    /^https:\/\/huggingface\.co\/([\w.-]+)\/([\w.-]+)\/resolve\/([\w.-]+)\/((?:onnx\/)?[\w.-]+)$/.exec(
      url,
    )
  if (!match) return undefined
  const [, owner, repo, revision, file] = match
  return {
    directory: `${owner}--${repo}`,
    name: `${revision}--${file.replace('/', '--')}`,
  }
}

async function fileHandle(url: string, create: boolean) {
  const path = modelPath(url)
  const root = path && (await openRoot())
  if (!root || !path) return undefined
  try {
    const models = await root.getDirectoryHandle(rootName, { create })
    const directory = await models.getDirectoryHandle(path.directory, {
      create,
    })
    return await directory.getFileHandle(path.name, { create })
  } catch (error) {
    if (
      create &&
      error instanceof DOMException &&
      error.name === 'QuotaExceededError'
    )
      throw error
    return undefined
  }
}

async function storedFile(url: string) {
  try {
    const file = await (await fileHandle(url, false))?.getFile()
    return file?.size ? file : undefined
  } catch {
    return undefined
  }
}

export async function savedModelAsset(url: string) {
  const path = modelPath(url)
  if (!path) return undefined
  const file = await storedFile(url)
  if (file)
    return new Response(file, { headers: { [bytesHeader]: String(file.size) } })
  try {
    return await (await caches.open(modelCache)).match(url)
  } catch {
    return undefined
  }
}

export function modelAssetSize(response: Response) {
  return Number(response.headers.get(bytesHeader)) || 0
}

export async function modelAssetKeys(urls: string[]) {
  const keys = new Set<string>()
  try {
    for (const request of await (await caches.open(modelCache)).keys())
      keys.add(request.url)
  } catch {
    // The origin-private model files are available independently of Cache Storage.
  }
  await Promise.all(
    urls
      .filter((url) => !keys.has(url))
      .map(async (url) => {
        if (await storedFile(url)) keys.add(url)
      }),
  )
  return keys
}

export async function storeModelAsset(
  url: string,
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onBytes: (length: number) => void,
  estimatedBytes = 0,
) {
  const canWrite =
    typeof globalThis.FileSystemFileHandle?.prototype.createWritable ===
    'function'
  const handle = canWrite ? await fileHandle(url, true) : undefined
  let writable: FileSystemWritableFileStream | undefined
  try {
    writable = await handle?.createWritable()
  } catch (error) {
    if (
      !(error instanceof DOMException) ||
      !['NotAllowedError', 'SecurityError', 'NotSupportedError'].includes(
        error.name,
      )
    )
      throw error
  }
  let bytes = 0
  const counted = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength
        onBytes(chunk.byteLength)
        controller.enqueue(chunk)
      },
      flush() {
        if (!bytes) throw new Error('The server returned an empty model file.')
      },
    }),
    { signal },
  )

  if (writable) {
    // The file becomes visible to readers when pipeTo closes the writable.
    // A canceled or broken download leaves the prior file intact.
    await counted.pipeTo(writable, { signal })
  } else {
    try {
      const cache = await caches.open(modelCache)
      const headers = estimatedBytes
        ? { [bytesHeader]: String(estimatedBytes) }
        : undefined
      await cache.put(url, new Response(counted, { headers }))
    } catch (error) {
      void counted.cancel().catch(() => undefined)
      throw error
    }
  }
}

export async function deleteModelAssets(prefix?: string) {
  const root = await openRoot()
  if (root) {
    try {
      if (prefix) {
        const path = modelPath(`${prefix}main/config.json`)
        if (path) {
          const models = await root.getDirectoryHandle(rootName)
          await models.removeEntry(path.directory, { recursive: true })
        }
      } else {
        await root.removeEntry(rootName, { recursive: true })
      }
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'NotFoundError')
        throw error
    }
  }
  if (!('caches' in globalThis) || !(await caches.has(modelCache))) return
  if (!prefix) {
    await caches.delete(modelCache)
    return
  }
  const cache = await caches.open(modelCache)
  await Promise.all(
    (await cache.keys())
      .filter((key) => key.url.startsWith(prefix))
      .map((key) => cache.delete(key)),
  )
}
