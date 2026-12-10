# OpenVoicePad

OpenVoicePad records or imports audio, transcribes it in the browser with Whisper, and stores the transcript in IndexedDB. Audio and transcripts stay on the device. Setup needs an internet connection to fetch the application and the selected Whisper model from Hugging Face.

## Development

Use Node.js 20.19+ or 22.12+.

```sh
npm install
npm run dev
npm test
npm run format
npm run format:check
npm run build
npm run preview
```

Open the URL Vite prints. Microphone capture requires a secure context, so use localhost during development and HTTPS on a deployed site. The service worker is enabled in the production build. Use the preview server to check installation and offline use.

For Chromium browser tests, build the app and then run:

```sh
npx playwright install chromium
npm run test:browser
```

The browser tests cover the recording workspace, persisted preferences, recovery of an IndexedDB checkpoint, removal of processed temporary PCM, and offline navigation. To exercise real inference in the import test, set `OPENVOICEPAD_TEST_AUDIO` to a short recording of original English test speech and `OPENVOICEPAD_TEST_EXPECTED` to a phrase spoken in it. The test downloads Whisper Tiny and runs WASM inference.

## Record and export

1. Open **AI models** to download a model, or select **Start recording** to prepare the current selection on first use.
2. Select a language, or leave **Automatic detection** enabled. Whisper identifies the language on the first speech chunk and reuses it for the rest of the session. For multilingual conversations with a dominant language, selecting it explicitly can improve consistency.
3. Grant microphone access. Pause or stop using the controls below the waveform. The timer reflects captured audio and excludes time spent paused.
4. Double-click a segment, or focus it and press Enter, to edit its text. Use **Save** for a manual checkpoint and **Export** for UTF-8 text, Markdown, JSON, SRT or WebVTT.
5. Rename the session in the title field and add tags under **Session details**. The library searches both titles and transcript text. It can export selected sessions as separate downloads.

For a plain text file containing only the spoken text, choose **Plain text** and clear title, metadata and timestamps. SRT always includes cue timestamps. WebVTT supports title and metadata as a note.

**Import audio** accepts files supported by the browser's decoder. PCM WAV is read in blocks and works well for long files. For other formats OpenVoicePad limits compressed inputs to 160 MiB and rejects decoded audio above 256 MiB. Browser decoders can allocate memory before the decoded-size check. Convert very long files to PCM WAV if needed.

## Summarize with local Ollama

On desktop, **Summarize** sends the completed transcript to Ollama’s `/api/generate` endpoint at `http://127.0.0.1:11434` on the same computer. OpenVoicePad inserts the transcript at `{{transcript}}` in the editable prompt, or appends it if the prompt has no placeholder. It sends transcripts in one request when they fit the model’s context and summarizes longer transcripts in sections. The dialog displays readable text and copies the original Markdown when the model includes it. If generation fails, the dialog offers highlights drawn from the transcript.

OpenVoicePad checks that the model is installed locally before sending transcript text and remembers the last model and prompt in this browser. The default generation settings are a 32,768-token context, up to 4,096 output tokens, temperature 0.1, top-p 0.9, top-k 40, and a repetition penalty of 1.05. Models with a smaller reported context use lower limits.

1. Install Ollama and keep it bound to `127.0.0.1:11434`. Quit any existing Ollama instance before starting it with different environment variables. Set `OLLAMA_NO_CLOUD=1` to disable cloud features. [Ollama setup](https://docs.ollama.com/faq)
2. If you use OpenVoicePad on Vercel, including as an installed PWA, add `https://openvoicepad.vercel.app` to `OLLAMA_ORIGINS` and restart Ollama. For a custom domain or preview deployment, use that deployment’s exact origin. Include `OLLAMA_ORIGINS` each time you start Ollama manually.

   ```sh
   OLLAMA_HOST=127.0.0.1:11434 OLLAMA_NO_CLOUD=1 OLLAMA_ORIGINS=https://openvoicepad.vercel.app ollama serve
   ```

   For the macOS Ollama app, set these variables with `launchctl setenv` and restart the app. A local OpenVoicePad development address works with Ollama's default loopback origin rules. [Ollama origin configuration](https://docs.ollama.com/faq)

3. If you have no text model installed, run `ollama pull qwen3:4b` or pull another model that can generate text. [Qwen3 model options](https://ollama.com/library/qwen3)
4. Open a completed transcript and select **Summarize**. Choose from the models listed by Ollama, edit **Summary prompt** if needed, then select **Generate summary**. Use **Refresh models** after installing a model. Grant local network access if the browser asks. If the hosted app cannot access Ollama, open the app locally using `npm run dev`. [Browser local network access](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access)

If the installed Vercel PWA cannot find Ollama, run this check while Ollama is running.

```sh
curl -i -H 'Origin: https://openvoicepad.vercel.app' http://127.0.0.1:11434/api/tags
```

`403 Forbidden` means Ollama rejected the app’s origin. Restart Ollama with the settings in step 2. A successful response includes `200 OK`, the model list, and `Access-Control-Allow-Origin: https://openvoicepad.vercel.app`. In the PWA, open **Summarize**, select **Refresh models** if the dialog is already open, and allow Chrome to access apps on your device if prompted. If you previously blocked access, update the permission in Chrome’s site settings for OpenVoicePad. [Chrome’s local network access guide](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access)

## Models and browser support

OpenVoicePad pins Transformers.js 3.8.1 and uses the ONNX Runtime Web build shipped with it. The app downloads each model's tokenizer, configuration, encoder and merged decoder. All configured graphs use embedded weights. Repository listings and file suffixes were checked against the Transformers.js dtype documentation.

| Mode             | Multilingual ONNX repository                                                                  | Parameters | Published graph sizes, Q8 / Q4 / Q4F16 |
| ---------------- | --------------------------------------------------------------------------------------------- | ---------: | -------------------------------------: |
| Maximum accuracy | [Large V3](https://huggingface.co/onnx-community/whisper-large-v3-ONNX/tree/main/onnx)        |      1.55B |             1.83 GB / 1.22 GB / 980 MB |
| High accuracy    | [Large V3 Turbo](https://huggingface.co/onnx-community/whisper-large-v3-turbo/tree/main/onnx) |       809M |              1.09 GB / 759 MB / 564 MB |
| Balanced         | [Small](https://huggingface.co/Xenova/whisper-small/tree/main/onnx)                           |       244M |               249 MB / 299 MB / 200 MB |
| Fast             | [Base](https://huggingface.co/Xenova/whisper-base/tree/main/onnx)                             |        74M |                 77 MB / 143 MB / 83 MB |
| Lightweight      | [Tiny](https://huggingface.co/Xenova/whisper-tiny/tree/main/onnx)                             |        39M |                  41 MB / 96 MB / 52 MB |

Sizes exclude small metadata files and are rounded. Q8 uses the repository's `_quantized.onnx` graph. Q4 uses `_q4.onnx`. Q4F16 uses `_q4f16.onnx` and is selectable with WebGPU `shader-f16` support. The automatic WebGPU profile uses Q4 with FP32 activations. FP16 can change timestamp and transcription quality. The Windows and macOS GPU driver, browser, model and precision all affect memory use and speed. [Transformers.js dtype documentation](https://huggingface.co/docs/transformers.js/en/guides/dtypes)

The automatic mode selects Turbo on desktop adapters that pass the capability checks and Tiny Q8 on WASM on phones and tablets to reduce memory use. Other devices start with Small. Without WebGPU the app uses WASM. If a model cannot load, **AI models** offers a WASM fallback. To recover audio after a failure, keep the same model or explicitly select a different recovery profile. Large V3 Turbo supports transcription only in OpenVoicePad. Choose another multilingual model to translate speech into English. [Whisper model documentation](https://github.com/openai/whisper#available-models-and-languages)

Model startup reads the cached graphs into memory and then initializes the inference device. If startup takes more than 15 seconds, **Show fallback** lets you stop the attempt and choose a smaller WASM profile. In an automatic configuration, Turbo has a 30-second startup budget for new recordings and imports. If it fails, OpenVoicePad announces the change and tries a cached multilingual WASM model or downloads Base before opening the microphone or processing the file. The successful choice is remembered in this browser. You can explicitly select Turbo to retry it. Explicit selections have a two-minute startup limit.

Use a recent browser with AudioWorklet, IndexedDB, Cache Storage, WebAssembly SIMD and service workers. WebGPU availability depends on the system and browser. For devices under memory pressure, use Base or Tiny. Large V3 can exceed a tab's memory limits even on a system with sufficient free disk space. iOS and iPadOS can suspend audio capture when backgrounded or locked, including in an installed PWA. Transcription speed and recognition quality vary, particularly for smaller models and noisy audio.

## Storage and recovery

- With autosave enabled, the active session is checkpointed when each inference job finishes. A transcript update and deletion of that job's temporary PCM share an IndexedDB transaction.
- Pending audio is staged on disk. A lagging model can process buffered audio after recording stops. OpenVoicePad stops capture with a status message when the pending queue reaches 30 minutes or local storage becomes unavailable.
- When a recording is interrupted, reopen it and select **Retry pending audio** to process saved audio that has not been transcribed. Audio still in the open chunk or AudioWorklet at the time of a sudden reload may be lost.
- Leaving **Save original audio** off removes temporary PCM after processing. With retention enabled, processed mono audio can be downloaded as a 16 kHz WAV file from **Session details**.
- Timestamp tokens are approximate and the overlap removal is heuristic. The transcript is editable.
- Model files are streamed to the browser’s origin-private file system where supported. Existing model downloads in Cache Storage are still usable, and Cache Storage remains available as a fallback. After downloading a model, wait for **Offline available** in the production app. The status checks both the selected model files and the service worker cache, which includes the inference worker, AudioWorklet and WASM runtime. The browser may evict local data under storage pressure. Export important transcripts regularly.
- **Delete local data** removes recordings, queued or retained audio, settings and model weights. The application shell can still be opened.

## Architecture

| Layer                                              | Location                                                          |
| -------------------------------------------------- | ----------------------------------------------------------------- |
| Recording, library, models and preferences         | `src/components/`, `src/pages/`, `src/App.tsx`                    |
| Audio lifecycle                                    | `src/hooks/useMicrophone.ts`, `src/hooks/useRecording.ts`         |
| Capture, resampling, activity detection and import | `src/audio/`                                                      |
| Model catalog, download, worker client and queue   | `src/services/`, `src/hooks/useModelManager.ts`                   |
| Local ONNX inference and partial text              | `src/workers/whisper.worker.ts`                                   |
| IndexedDB checkpoints and export formats           | `src/services/storageService.ts`, `src/services/exportService.ts` |
| PWA shell, runtime and manifest                    | `src/workers/service-worker.js`, `vite.config.ts`, `public/`      |

The AudioWorklet emits PCM blocks through the capture controller. An adaptive chunker tracks sample offsets, cuts speech near pauses and carries a short overlap into the next window. The queue sends one chunk at a time to the Whisper worker. The worker streams provisional text while decoding and returns timestamped segments. The transcript controller removes overlapping words and persists the resulting segments.

## Verification

The production build and unit tests can run without model downloads. Browser inference tests require access to Hugging Face and a browser that can start a local preview connection. Microphone permission, WebGPU performance, device loss, offline inference and long recordings should be validated on the target hardware.
