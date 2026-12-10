import { Clipboard, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  defaultSummaryPrompt,
  listOllamaModels,
  ollamaOrigin,
  summarizeLocally,
  type SummaryRequest,
  type SummaryResult,
} from '../../services/summaryService'
import type { SummaryPreferences } from '../../types'
import { plainTextSummary, transcriptHighlights } from '../../utils/summary'
import { Modal, Select } from '../layout/Controls'

export function SummaryDialog({
  request,
  lastUsed,
  remember,
  releaseWhisper,
  close,
}: {
  request: SummaryRequest
  lastUsed?: SummaryPreferences
  remember: (preferences: SummaryPreferences) => void
  releaseWhisper: () => void
  close: () => void
}) {
  const [model, setModel] = useState(lastUsed?.model ?? '')
  const [prompt, setPrompt] = useState(
    () => lastUsed?.prompt ?? defaultSummaryPrompt,
  )
  const [models, setModels] = useState<string[]>()
  const [refresh, setRefresh] = useState(0)
  const [stage, setStage] = useState('')
  const [summary, setSummary] = useState<SummaryResult>()
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const operation = useRef<AbortController | null>(null)

  useEffect(() => () => operation.current?.abort(), [])

  useEffect(() => {
    const controller = new AbortController()
    void listOllamaModels(controller.signal)
      .then((installed) => {
        if (controller.signal.aborted) return
        setModels(installed)
        setModel((previous) => {
          if (installed.includes(previous)) return previous
          return installed.includes('qwen3:4b')
            ? 'qwen3:4b'
            : (installed[0] ?? '')
        })
      })
      .catch((issue) => {
        if (controller.signal.aborted) return
        setModels([])
        setError(
          issue instanceof Error
            ? issue.message
            : 'Could not load Ollama models. Refresh the list and retry.',
        )
      })
    return () => controller.abort()
  }, [refresh])

  async function start() {
    if (operation.current || !models?.includes(model) || !prompt.trim()) return
    const controller = new AbortController()
    operation.current = controller
    setError('')
    try {
      setSummary(
        await summarizeLocally(
          { ...request, prompt },
          model,
          controller.signal,
          setStage,
          () => {
            remember({ model, prompt })
            releaseWhisper()
          },
        ),
      )
    } catch (issue) {
      if (!controller.signal.aborted)
        setError(
          issue instanceof Error
            ? issue.message
            : 'Could not generate the summary. Retry or view transcript highlights.',
        )
    } finally {
      operation.current = null
      if (!controller.signal.aborted) setStage('')
    }
  }

  async function copy() {
    if (!summary) return
    try {
      await navigator.clipboard.writeText(summary.text)
      setCopied(true)
    } catch {
      setError(
        'Could not access the clipboard. Select the summary and copy it manually.',
      )
    }
  }

  function dismiss() {
    operation.current?.abort()
    close()
  }

  return (
    <Modal
      title="Session summary"
      close={dismiss}
      className="[--dialog-width:760px]"
    >
      <form
        className="dialog-form"
        onSubmit={(event) => {
          event.preventDefault()
          void start()
        }}
      >
        {summary ? (
          <>
            {summary.extractive && (
              <p className="muted">
                These highlights are excerpts from the transcript.
              </p>
            )}
            <div
              className="max-h-[50dvh] overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]"
              tabIndex={0}
              aria-label="Summary text"
            >
              {summary.extractive
                ? summary.text
                : plainTextSummary(summary.text)}
            </div>
          </>
        ) : stage || !models ? (
          <p role="status" className="flex items-center gap-2">
            <LoaderCircle
              aria-hidden="true"
              size={16}
              className="shrink-0 motion-safe:animate-spin"
            />
            {stage || 'Loading installed Ollama models'}
          </p>
        ) : (
          <>
            {models.length ? (
              <label className="form-field">
                Ollama model
                <Select
                  value={model}
                  onChange={(event) => {
                    setModel(event.target.value)
                    setError('')
                  }}
                >
                  {models.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </Select>
              </label>
            ) : (
              !error && (
                <p>
                  No local Ollama models found. Install a model and refresh the
                  list.
                </p>
              )
            )}
            <label className="form-field">
              Summary prompt
              <textarea
                className="resize-y p-3 leading-relaxed"
                rows={6}
                required
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
              />
              <span>
                Use <code>{'{{transcript}}'}</code> to place the transcript in
                the prompt.
              </span>
            </label>
            <p className="muted text-sm">
              The transcript will be sent to Ollama on this computer at{' '}
              <code>{ollamaOrigin}</code>.
            </p>
            <details className="detail-box text-sm">
              <summary>Ollama setup</summary>
              <p className="mt-2">
                Start Ollama and install a text model, for example with{' '}
                <code>ollama pull qwen3:4b</code>. When using the hosted app,
                add{' '}
                <code className="[overflow-wrap:anywhere]">
                  {window.location.origin}
                </code>{' '}
                to <code>OLLAMA_ORIGINS</code> and restart Ollama.
              </p>
            </details>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions flex-wrap">
          <button
            type="button"
            className="button subtle-button"
            onClick={dismiss}
          >
            {summary ? 'Close' : 'Cancel'}
          </button>
          {!stage && !summary && models && (
            <button
              type="button"
              className="button"
              onClick={() => {
                setModels(undefined)
                setError('')
                setRefresh((previous) => previous + 1)
              }}
            >
              Refresh models
            </button>
          )}
          {!stage && !summary && models && prompt !== defaultSummaryPrompt && (
            <button
              type="button"
              className="button"
              onClick={() => setPrompt(defaultSummaryPrompt)}
            >
              Reset prompt
            </button>
          )}
          {!stage && !summary && error && (
            <button
              type="button"
              className="button"
              onClick={() => {
                setError('')
                setSummary({
                  text: transcriptHighlights(request.text),
                  extractive: true,
                })
              }}
            >
              Show transcript highlights
            </button>
          )}
          {summary ? (
            <button
              type="button"
              className="button primary-button"
              onClick={() => void copy()}
            >
              <Clipboard size={15} />{' '}
              {copied
                ? 'Copied'
                : summary.extractive
                  ? 'Copy highlights'
                  : 'Copy summary'}
            </button>
          ) : !stage && models?.length ? (
            <button
              type="submit"
              className="button primary-button"
              disabled={!prompt.trim()}
            >
              Generate summary
            </button>
          ) : null}
        </div>
      </form>
    </Modal>
  )
}
