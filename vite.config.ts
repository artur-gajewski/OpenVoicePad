import { createHash } from 'node:crypto'
import {
  access,
  copyFile,
  mkdir,
  readFile,
  readdir,
  writeFile,
} from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const require = createRequire(import.meta.url)
const runtime = dirname(require.resolve('@huggingface/transformers'))
const runtimeFiles = [
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
]

function offlineShell(): Plugin {
  let output: string
  async function files(directory: string, prefix = ''): Promise<string[]> {
    const entries = await readdir(directory, { withFileTypes: true })
    return (
      await Promise.all(
        entries.map((entry) =>
          entry.isDirectory()
            ? files(join(directory, entry.name), prefix + entry.name + '/')
            : [prefix + entry.name],
        ),
      )
    ).flat()
  }
  return {
    name: 'openvoicepad-offline-shell',
    configResolved(config) {
      output = resolve(config.root, config.build.outDir)
    },
    configureServer(server) {
      server.middlewares.use('/runtime', (request, response, next) => {
        const name = request.url?.split('?')[0].slice(1) ?? ''
        if (!runtimeFiles.includes(name)) return next()
        response.setHeader(
          'Content-Type',
          name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
        )
        createReadStream(join(runtime, name)).on('error', next).pipe(response)
      })
    },
    async closeBundle() {
      const dir = join(output, 'runtime')
      await mkdir(dir, { recursive: true })
      await Promise.all(
        runtimeFiles.map(async (name) => {
          const path = join(dir, name)
          try {
            await access(path)
          } catch {
            await copyFile(join(runtime, name), path)
          }
        }),
      )
      const source = await readFile('src/workers/service-worker.js', 'utf8')
      const entries = (await files(output))
        .filter((name) => name !== 'sw.js')
        .sort()
      const hash = createHash('sha256')
        .update(source)
        .update(entries.join('|'))
        .update(await readFile(join(output, 'index.html')))
      const versionedFiles = entries.filter(
        (name) => !name.startsWith('assets/') && !name.startsWith('runtime/'),
      )
      for (const name of versionedFiles)
        hash.update(await readFile(join(output, name)))
      const script = source
        .replace(
          '__SHELL_NAME__',
          'openvoicepad-shell-' + hash.digest('hex').slice(0, 16),
        )
        .replace(
          '__SHELL_ASSETS__',
          JSON.stringify(entries.map((name) => '/' + name)),
        )
      await writeFile(join(output, 'sw.js'), script)
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), offlineShell()],
  worker: {
    format: 'es',
    rollupOptions: {
      output: {
        assetFileNames: (asset) =>
          asset.names.includes(runtimeFiles[1])
            ? 'runtime/[name][extname]'
            : 'assets/[name]-[hash][extname]',
      },
    },
  },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
})
