import { readFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import { expect, test } from '@playwright/test'
import { transformWithEsbuild } from 'vite'
import { modelCache, modelFiles, modelUrl } from '../src/services/modelService'
import { ollamaOrigin } from '../src/services/summaryService'
import {
  automaticTurboTimeoutMs,
  modelLoadNoticeMs,
} from '../src/services/whisperService'
import type { Profile, Session } from '../src/types'

const session: Session = {
  id: 'local-session',
  title: 'Observatory Closing Notes',
  duration: 12,
  language: 'en',
  task: 'transcribe',
  profile: { model: 'tiny', device: 'wasm', precision: 'q8' },
  created: '2026-12-09T12:00:00Z',
  updated: '2026-12-09T12:00:01Z',
  segments: [
    {
      id: 'segment',
      start: 1,
      end: 11,
      paragraph: true,
      text: 'The telescope is ready. The roof is open.',
    },
  ],
  source: 'microphone',
  state: 'unfinished',
  tags: ['Personal Notes'],
  retainAudio: false,
  paragraphs: true,
  paragraphSilence: 2,
}

test.beforeEach(async ({ page }) => {
  if (process.env.OPENVOICEPAD_TEST_VIRTUAL === '1') {
    await page.addInitScript(() => {
      // The single-process test browser cannot start a platform media service.
      Object.defineProperty(navigator, 'mediaDevices', { value: undefined })
    })
    await page.route('http://127.0.0.1:4173/**', async (route) => {
      const file = new URL(route.request().url()).pathname
      const path = resolve('dist', file === '/' ? 'index.html' : file.slice(1))
      const types: Record<string, string> = {
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.html': 'text/html',
        '.wasm': 'application/wasm',
        '.png': 'image/png',
        '.webmanifest': 'application/manifest+json',
      }
      if (!path.startsWith(resolve('dist') + '/')) return route.abort()
      try {
        await route.fulfill({
          contentType: types[extname(path)],
          body: await readFile(path),
        })
      } catch {
        await route.fulfill({ status: 404 })
      }
    })
  }
  const { code } = await transformWithEsbuild(
    await readFile('src/services/storageService.ts', 'utf8'),
    'storage.ts',
    { format: 'esm' },
  )
  await page.route('**/__test-storage.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: code }),
  )
  await page.goto('/')
})

test('opens into the recording workspace and exposes language choices', async ({
  page,
}) => {
  await expect(page).toHaveTitle('OpenVoicePad')
  await expect(page.getByText('OpenVoicePad', { exact: true })).toBeVisible()
  const manifest = await page.evaluate(async () =>
    (await fetch('/manifest.webmanifest')).json(),
  )
  expect(manifest).toMatchObject({
    name: 'OpenVoicePad',
    short_name: 'OpenVoicePad',
    id: '/',
  })
  await expect(
    page.getByRole('heading', { name: 'New recording' }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Start recording' }),
  ).toBeEnabled()
  const language = page.getByLabel('Recognition language')
  await language.selectOption('en')
  await page.reload()
  await expect(language).toHaveValue('en')
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Library' })
    .click()
  await expect(page.getByText('No recordings saved')).toBeVisible()
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'About' })
    .click()
  await expect(
    page.getByRole('heading', { name: 'About OpenVoicePad' }),
  ).toBeVisible()
  await expect(
    page.getByText(
      `Copyright (C) ${new Date().getFullYear()}, Artur Gajewski`,
      { exact: true },
    ),
  ).toBeVisible()
  await expect(
    page.getByText('GNU Affero General Public License v3 (AGPL v3)', {
      exact: true,
    }),
  ).toBeVisible()
  await page.getByText('Read the full license', { exact: true }).click()
  const license = page.getByLabel('Full license text')
  await expect(license).toBeVisible()
  expect(await license.textContent()).toBe(await readFile('LICENSE', 'utf8'))
  const licenseWidth = await license.evaluate(
    (element) => element.closest('details')!.getBoundingClientRect().width,
  )
  const contentWidth = await page.locator('.content').evaluate((element) => {
    const style = getComputedStyle(element)
    return (
      element.clientWidth -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight)
    )
  })
  expect(licenseWidth).toBeCloseTo(contentWidth)
})

test('a mobile recording title spans the full header above the session actions', async ({
  page,
}) => {
  const title =
    'Instructions for Opening the Butterfly House During the Spring Fair'
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(
    async (input: Session) => {
      const path = '/__test-storage.js'
      const storage: typeof import('../src/services/storageService') =
        await import(path)
      await storage.saveSession(input)
    },
    { ...session, title },
  )
  await page.reload()
  const input = page.getByRole('textbox', { name: 'Recording title' })
  await expect(input).toHaveValue(title)
  const header = await page.locator('.record-heading').boundingBox()
  const field = await input.boundingBox()
  const actions = await page
    .getByRole('button', { name: 'Session details' })
    .boundingBox()
  expect(field!.x).toBeCloseTo(header!.x)
  expect(field!.width).toBeCloseTo(header!.width)
  expect(actions!.y).toBeGreaterThanOrEqual(field!.y + field!.height)
})

test('IndexedDB checkpoints pending audio, commits transcript and clears temporary PCM', async ({
  page,
}) => {
  const state = await page.evaluate(async (input: Session) => {
    const path = '/__test-storage.js'
    const storage: typeof import('../src/services/storageService') =
      await import(path)
    await storage.saveSession(input)
    const job = {
      id: 'pending',
      sessionId: input.id,
      start: 11,
      overlap: 0,
      seconds: 1,
      speech: true,
    }
    await storage.storeJob({ ...job, pcm: new Float32Array([0.1, 0.2]) })
    const pending = await storage.listJobs(input.id)
    const pcm = await storage.jobSamples(job.id)
    await storage.finishJob(job, { ...input, title: 'Recovered transcription' })
    const remaining = await storage.listJobs(input.id)
    const gone = await storage.jobSamples(job.id).then(
      () => false,
      () => true,
    )
    return { pending, remaining, pcmLength: pcm.length, gone }
  }, session)
  expect(state).toMatchObject({
    pending: [{ id: 'pending' }],
    remaining: [],
    pcmLength: 2,
    gone: true,
  })
  await page.reload()
  await expect(
    page.getByRole('textbox', { name: 'Recording title' }),
  ).toHaveValue('Recovered transcription')
  await expect(
    page.getByRole('textbox', { name: /Transcript at/ }),
  ).toContainText('The telescope is ready. The roof is open.')
  await expect(
    page.getByRole('button', { name: 'Format', exact: true }),
  ).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Summarize' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Retry pending audio' }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Retry pending audio' })
    .click()
  await expect(page.getByText('Saved session', { exact: true })).toBeVisible()
  await page.getByRole('textbox', { name: /Transcript at/ }).press('Enter')
  const editor = page.getByRole('textbox', { name: /Edit text at/ })
  await editor.fill(
    'the roof\nis open,\nand the telescope is ready. bring a jacket',
  )
  await editor.press('Escape')
  const actions = page.locator('.editor-actions').getByRole('button')
  await expect(actions).toHaveText([
    'Format',
    'Summarize',
    'Copy',
    'Save',
    'Export',
  ])
  await actions.first().click()
  await expect(page.locator('.segment-text')).toHaveCount(2)
  await expect(page.locator('.segment-text').first()).toContainText(
    'The roof is open, and the telescope is ready.',
  )
  await expect(page.locator('.segment-text').last()).toContainText(
    'Bring a jacket.',
  )
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(
    page.getByText('Transcription saved', { exact: true }),
  ).toBeVisible()
  await page.reload()
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Library' })
    .click()
  await page
    .getByRole('button', { name: 'Recovered transcription', exact: true })
    .click()
  await expect(page.locator('.segment-text').first()).toContainText(
    'The roof is open, and the telescope is ready.',
  )
  await expect(page.locator('.segment-text').last()).toContainText(
    'Bring a jacket.',
  )
})

test('desktop summaries use only the local Ollama API and recover when a model is missing', async ({
  page,
}) => {
  await page.evaluate(async (input: Session) => {
    const path = '/__test-storage.js'
    const storage: typeof import('../src/services/storageService') =
      await import(path)
    await storage.saveSession({ ...input, state: 'complete' })
  }, session)
  await page.reload()
  const recent = page.locator('.recent-row').filter({ hasText: session.title })
  await recent.click()

  let installed = false
  let includeDefaultModel = false
  const requests: { path: string; body: Record<string, unknown> | null }[] = []
  await page.route(ollamaOrigin + '/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const headers = {
      'Access-Control-Allow-Origin': 'http://127.0.0.1:4173',
      'Access-Control-Allow-Headers': 'content-type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    }
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers })
      return
    }

    requests.push({ path, body: request.postDataJSON() })
    if (path === '/api/tags') {
      const models = installed
        ? ['gemma3:4b', ...(includeDefaultModel ? ['qwen3:4b'] : [])]
        : ['qwen3:4b', 'qwen3:8b', 'gpt-oss:120b-cloud']
      await route.fulfill({
        headers,
        json: { models: models.map((name) => ({ name })) },
      })
    } else if (path === '/api/show') {
      await route.fulfill(
        installed
          ? {
              headers,
              json: { model_info: { 'general.architecture': 'qwen3' } },
            }
          : { status: 404, headers, json: { error: 'model not found' } },
      )
    } else {
      await route.fulfill({
        headers,
        json: {
          done: true,
          response:
            '## Summary\n\n- The telescope is ready, and the observatory roof is open.',
        },
      })
    }
  })

  const summarize = page.getByRole('button', { name: 'Summarize', exact: true })
  await summarize.click()
  const dialog = page.getByRole('dialog', { name: 'Session summary' })
  const originalViewport = page.viewportSize()!
  for (const [width, ratio] of [
    [390, 0.9],
    [1499, 0.9],
    [1500, 0.5],
    [1920, 0.5],
  ]) {
    await page.setViewportSize({ width, height: originalViewport.height })
    expect((await dialog.boundingBox())!.width).toBeCloseTo(width * ratio, 1)
  }
  await page.setViewportSize(originalViewport)
  const generate = dialog.getByRole('button', { name: 'Generate summary' })
  await expect(dialog.getByLabel('Ollama model')).toHaveValue('qwen3:4b')
  await expect(dialog).toContainText(ollamaOrigin)
  await expect(dialog.getByRole('option')).toHaveText(['qwen3:4b', 'qwen3:8b'])
  expect(requests).toEqual([{ path: '/api/tags', body: null }])
  const prompt = dialog.getByRole('textbox', { name: 'Summary prompt' })
  await expect(prompt).toHaveValue(/\{\{transcript\}\}/)
  await prompt.fill('   ')
  await expect(generate).toBeDisabled()
  const customPrompt =
    'Summarize only the observatory setup.\n\n<transcript>\n{{transcript}}\n</transcript>'
  await prompt.fill(customPrompt)

  await generate.click()
  await expect(dialog.getByRole('alert')).toContainText(
    'Ollama could not open qwen3:4b',
  )
  await expect(dialog.getByRole('alert')).toContainText('ollama show qwen3:4b')
  expect(requests[1]).toEqual({
    path: '/api/show',
    body: { model: 'qwen3:4b' },
  })
  await expect(
    dialog.getByRole('button', { name: 'Show transcript highlights' }),
  ).toBeVisible()

  installed = true
  await dialog.getByRole('button', { name: 'Refresh models' }).click()
  await expect(dialog.getByRole('option')).toHaveText(['gemma3:4b'])
  await expect(dialog.getByLabel('Ollama model')).toHaveValue('gemma3:4b')
  await expect(prompt).toHaveValue(customPrompt)
  await generate.click()
  await expect(dialog.getByLabel('Summary text')).toContainText(
    'The telescope is ready, and the observatory roof is open.',
  )
  expect(requests.map(({ path }) => path)).toEqual([
    '/api/tags',
    '/api/show',
    '/api/tags',
    '/api/show',
    '/api/generate',
  ])
  expect(requests[4].body).toMatchObject({
    model: 'gemma3:4b',
    think: false,
    prompt: customPrompt.replace(
      '{{transcript}}',
      'The telescope is ready. The roof is open.',
    ),
    options: { num_ctx: 32768, num_predict: 4096 },
  })
  await dialog
    .getByRole('button', { name: 'Close', exact: true })
    .last()
    .click()
  await expect(
    page.getByRole('textbox', { name: /Transcript at/ }),
  ).toContainText('The telescope is ready. The roof is open.')

  includeDefaultModel = true
  await page.reload()
  await recent.click()
  await summarize.click()
  await expect(dialog.getByRole('option')).toHaveText(['gemma3:4b', 'qwen3:4b'])
  await expect(dialog.getByLabel('Ollama model')).toHaveValue('gemma3:4b')
  await expect(prompt).toHaveValue(customPrompt)
  await dialog.getByRole('button', { name: 'Reset prompt' }).click()
  await expect(prompt).toHaveValue(/\{\{transcript\}\}/)
  await expect(prompt).not.toHaveValue(customPrompt)
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  installed = false
  await summarize.click()
  await expect(dialog.getByLabel('Ollama model')).toHaveValue('qwen3:4b')
  await expect(prompt).toHaveValue(customPrompt)
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 15) Mobile',
    })
  })
  await page.reload()
  await recent.click()
  await expect(
    page.getByRole('button', { name: 'Start recording' }),
  ).toBeEnabled()
  await expect(
    page.getByRole('button', { name: 'Format', exact: true }),
  ).toBeVisible()
  await expect(summarize).toHaveCount(0)
})

test('recent recordings show a delete action on hover and require confirmation', async ({
  page,
}) => {
  await page.evaluate(async (input: Session) => {
    const path = '/__test-storage.js'
    const storage: typeof import('../src/services/storageService') =
      await import(path)
    await storage.saveSession({ ...input, state: 'complete' })
  }, session)
  await page.reload()
  const recent = page.locator('.recent-item')
  const remove = recent.getByRole('button', { name: `Delete ${session.title}` })
  await expect(remove).toHaveCSS('opacity', '0')
  await recent.hover()
  await expect(remove).toHaveCSS('opacity', '1')
  await remove.click()
  const confirmation = page.getByRole('dialog', { name: 'Delete recording' })
  await expect(confirmation).toBeVisible()
  await expect(confirmation).toContainText(session.title)
  const cancel = confirmation.getByRole('button', { name: 'Cancel' })
  await expect(cancel).toBeFocused()
  await cancel.click()
  await expect(confirmation).toHaveCount(0)
  await expect(recent).toHaveCount(1)
  await expect(
    page.getByRole('heading', { name: 'New recording' }),
  ).toBeVisible()

  await remove.click()
  await confirmation.getByRole('button', { name: 'Delete recording' }).click()
  await expect(
    page.getByText('Recording deleted', { exact: true }),
  ).toBeVisible()
  await page.reload()
  await expect(
    page.getByText('Saved recordings will appear here.'),
  ).toBeVisible()
})

test('a slow Turbo startup can be canceled and replaced with the WASM fallback', async ({
  page,
}) => {
  const profiles: Profile[] = [
    { model: 'turbo', device: 'wasm', precision: 'q4' },
    { model: 'small', device: 'wasm', precision: 'q8' },
  ]
  const keys = profiles.flatMap((profile) =>
    modelFiles(profile).map((file) => modelUrl(profile.model, file)),
  )
  await page.evaluate(
    async ({ keys, modelCache }) => {
      const cache = await caches.open(modelCache)
      await Promise.all(
        keys.map((key) => cache.put(key, new Response('test fixture'))),
      )
      Object.defineProperty(window, 'Worker', {
        value: class {
          onmessage?: (event: {
            data: { id: number; kind: string; text?: string }
          }) => void
          postMessage({ id, profile }: { id: number; profile: Profile }) {
            queueMicrotask(() =>
              this.onmessage?.({
                data:
                  profile.model === 'turbo'
                    ? { id, kind: 'progress', text: 'Initializing WASM' }
                    : { id, kind: 'ok' },
              }),
            )
          }
          terminate() {}
        },
      })
    },
    { keys, modelCache },
  )
  await page.clock.install()
  const navigation = page.getByRole('navigation', { name: 'Main navigation' })
  await navigation.getByRole('button', { name: 'Settings' }).click()
  await page.getByLabel('Inference device').selectOption('wasm')
  await navigation.getByRole('button', { name: 'AI models' }).click()
  await page
    .getByRole('row')
    .filter({ hasText: 'Large V3 Turbo' })
    .getByRole('button', { name: 'Use model' })
    .click()
  await expect(page.getByRole('status')).toContainText('Initializing WASM')
  await page.clock.fastForward(modelLoadNoticeMs)
  await page.getByRole('button', { name: 'Show fallback' }).click()
  await page.getByRole('button', { name: 'Use fallback' }).click()
  await expect(
    page.getByRole('row').filter({ hasText: 'Balanced' }),
  ).toContainText('In use')
})

test('automatic Turbo timeout uses cached WASM for a new session and remembers the working profile', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8 })
    Object.defineProperty(navigator, 'deviceMemory', { value: 8 })
    Object.defineProperty(navigator, 'gpu', {
      value: {
        requestAdapter: async () => ({
          features: new Set<string>(),
          limits: {
            maxBufferSize: 268435456,
            maxStorageBufferBindingSize: 134217728,
          },
        }),
      },
    })
  })
  await page.reload()
  await expect(page.getByLabel('Model', { exact: true })).toHaveValue('turbo')
  const profiles: Profile[] = [
    { model: 'turbo', device: 'webgpu', precision: 'q4' },
    { model: 'base', device: 'wasm', precision: 'q8' },
  ]
  const keys = profiles.flatMap((profile) =>
    modelFiles(profile).map((file) => modelUrl(profile.model, file)),
  )
  await page.evaluate(
    async ({ keys, modelCache }) => {
      const cache = await caches.open(modelCache)
      await Promise.all(
        keys.map((key) => cache.put(key, new Response('test fixture'))),
      )
      Object.defineProperty(window, 'Worker', {
        value: class {
          onmessage?: (event: {
            data: { id: number; kind: string; text?: string }
          }) => void
          postMessage({ id, profile }: { id: number; profile: Profile }) {
            queueMicrotask(() =>
              this.onmessage?.({
                data:
                  profile.model === 'turbo'
                    ? { id, kind: 'progress', text: 'Initializing WebGPU' }
                    : { id, kind: 'ok' },
              }),
            )
          }
          terminate() {}
        },
      })
    },
    { keys, modelCache },
  )
  const wav = Buffer.alloc(44 + 3200)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16000, 24)
  wav.writeUInt32LE(32000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(3200, 40)
  await page.clock.install()
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Import audio' })
    .click()
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'Silence.wav', mimeType: 'audio/wav', buffer: wav })
  await expect(
    page.getByText('Large V3 Turbo · Initializing WebGPU'),
  ).toBeVisible()
  await page.clock.fastForward(automaticTurboTimeoutMs)
  await expect(page.getByRole('alert')).toContainText(
    'Using Whisper Base on WASM',
  )
  await page.getByRole('button', { name: 'Open transcription' }).click()
  await page.getByRole('button', { name: 'Session details' }).click()
  await expect(page.getByRole('dialog')).toContainText('Whisper Base')
  await page.reload()
  await expect(page.getByLabel('Model', { exact: true })).toHaveValue('base')
})

test('model downloads resume through origin-private storage when Cache.put fails', async ({
  page,
}) => {
  const profile: Profile = { model: 'tiny', device: 'wasm', precision: 'q8' }
  const urls = modelFiles(profile).map((file) => modelUrl(profile.model, file))
  const sources = ['downloadModel', 'modelAssetStorage', 'modelService']
  await Promise.all(
    sources.map(async (name) => {
      const file = `src/services/${name}.ts`
      const { code } = await transformWithEsbuild(
        await readFile(file, 'utf8'),
        file,
        { format: 'esm' },
      )
      await page.route(`**/__model-test/${name}`, (route) =>
        route.fulfill({ contentType: 'text/javascript', body: code }),
      )
    }),
  )
  const requested: string[] = []
  await page.route('https://huggingface.co/**', (route) => {
    requested.push(route.request().url())
    return route.fulfill({
      contentType: 'application/octet-stream',
      body: 'model file fixture',
    })
  })

  const result = await page.evaluate(
    async ({ profile, urls, modelCache }) => {
      const downloadModule = '/__model-test/downloadModel'
      const serviceModule = '/__model-test/modelService'
      const assetsModule = '/__model-test/modelAssetStorage'
      const { downloadModel }: typeof import('../src/services/downloadModel') =
        await import(downloadModule)
      const {
        cachedProfile,
        removeModel,
      }: typeof import('../src/services/modelService') = await import(
        serviceModule
      )
      const {
        savedModelAsset,
        storeModelAsset,
      }: typeof import('../src/services/modelAssetStorage') = await import(
        assetsModule
      )
      const cache = await caches.open(modelCache)
      await cache.put(urls[0], new Response('legacy config'))
      let cacheWrites = 0
      Cache.prototype.put = async () => {
        cacheWrites++
        throw new DOMException('Unexpected internal error', 'UnknownError')
      }

      // An interrupted stream must never count as a downloaded graph.
      const broken = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new Error('Interrupted download'))
        },
      })
      let interrupted = false
      try {
        await storeModelAsset(
          urls.at(-1)!,
          broken,
          new AbortController().signal,
          () => undefined,
        )
      } catch {
        interrupted = true
      }
      const incomplete = !(await savedModelAsset(urls.at(-1)!))

      await downloadModel(
        profile,
        new AbortController().signal,
        () => undefined,
      )
      const complete = await cachedProfile(profile)
      const legacy = await (await savedModelAsset(urls[0]))?.text()
      const graph = await (await savedModelAsset(urls.at(-1)!))?.text()
      await removeModel(profile.model)
      const removed =
        !(await cachedProfile(profile)) &&
        !(await savedModelAsset(urls[0])) &&
        !(await savedModelAsset(urls.at(-1)!))
      return {
        cacheWrites,
        interrupted,
        incomplete,
        complete,
        legacy,
        graph,
        removed,
      }
    },
    { profile, urls, modelCache },
  )

  expect(result).toEqual({
    cacheWrites: 0,
    interrupted: true,
    incomplete: true,
    complete: true,
    legacy: 'legacy config',
    graph: 'model file fixture',
    removed: true,
  })
  expect(requested).toEqual(urls.slice(1))
})

test.describe('live server checks', () => {
  test.skip(
    process.env.OPENVOICEPAD_TEST_VIRTUAL === '1',
    'Requires a real local HTTP server.',
  )
  const file = process.env.OPENVOICEPAD_TEST_AUDIO
  const phrase = process.env.OPENVOICEPAD_TEST_EXPECTED

  test('production shell reloads offline after the service worker installs', async ({
    page,
    context,
  }) => {
    await expect
      .poll(
        () => page.evaluate(() => Boolean(navigator.serviceWorker.controller)),
        { timeout: 20000 },
      )
      .toBe(true)
    await context.setOffline(true)
    await page.reload()
    await expect(
      page.getByRole('heading', { name: 'New recording' }),
    ).toBeVisible()
  })

  test.describe('local speech inference', () => {
    test.skip(
      !file || !phrase,
      'Requires an audio fixture and Hugging Face access.',
    )

    test('imports speech with the real Tiny WASM model', async ({ page }) => {
      test.setTimeout(180000)
      const navigation = page.getByRole('navigation', {
        name: 'Main navigation',
      })
      await navigation.getByRole('button', { name: 'Settings' }).click()
      await page.getByLabel('Whisper model').selectOption('tiny')
      await page.getByLabel('Inference device').selectOption('wasm')
      await page.getByLabel('Recognition language').selectOption('en')
      await navigation.getByRole('button', { name: 'Import audio' }).click()
      await page.locator('input[type=file]').setInputFiles(file!)
      await page
        .getByRole('button', { name: 'Open transcription' })
        .click({ timeout: 175000 })
      await expect(page.getByLabel('Transcript text')).toContainText(phrase!, {
        ignoreCase: true,
      })
    })
  })
})
