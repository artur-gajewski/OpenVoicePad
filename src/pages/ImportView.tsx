import { useRef, useState } from 'react'
import { FileAudio, Upload } from 'lucide-react'
import { ViewHeading } from '../components/layout/ViewHeading'
import type { Recording } from '../hooks/useRecording'
import type { Session } from '../types'
import { clock } from '../utils/time'

export function ImportView({
  recording,
  locked,
  detail,
  session,
  open,
}: {
  recording: Recording
  locked: boolean
  detail: string
  session?: Session
  open: (id: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [filename, setFilename] = useState('')
  const processing =
    recording.importActive || (filename && recording.phase === 'preparing')
  const total = recording.importDuration
  const done = recording.diagnostics.processed
  const remaining =
    done > 0 && total > 0
      ? Math.max(0, ((total - done) * recording.elapsed) / done)
      : undefined

  async function choose(file?: File) {
    if (!file || locked) return
    setFilename(file.name)
    await recording.importFile(file)
    setFilename('')
  }

  return (
    <section className="view-stack">
      <ViewHeading
        title="Import audio"
        description="Transcribe an audio file stored on this device."
      />
      <div
        className={`import-drop ${dragging ? 'dragging' : ''}`}
        onDragOver={(event) => {
          event.preventDefault()
          if (!locked) setDragging(true)
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node))
            setDragging(false)
        }}
        onDrop={(event) => {
          event.preventDefault()
          setDragging(false)
          void choose(event.dataTransfer.files[0])
        }}
      >
        <span className="empty-icon">
          <FileAudio size={27} strokeWidth={1.5} />
        </span>
        <h2>
          {processing
            ? filename || 'Transcribing audio'
            : 'Drop an audio file here'}
        </h2>
        <p>
          {processing
            ? detail || 'Transcribing audio'
            : 'MP3, WAV, M4A, OGG, WebM and supported FLAC files'}
        </p>
        <input
          type="file"
          hidden
          ref={input}
          accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac,.webm"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            void choose(file)
          }}
        />
        {!processing && (
          <button
            className="button primary-button"
            disabled={locked}
            onClick={() => input.current?.click()}
          >
            <Upload size={16} /> Choose audio file
          </button>
        )}
        {processing && (
          <>
            <progress
              aria-label="Transcription progress"
              max={total || 1}
              value={total ? Math.min(total, done) : undefined}
            />
            <div className="import-times">
              <span>
                {total
                  ? `${Math.min(100, Math.floor((done / total) * 100))}%`
                  : 'Preparing'}{' '}
                · {clock(recording.elapsed)} elapsed
              </span>
              <span>
                {remaining === undefined
                  ? 'Estimating remaining time'
                  : `About ${clock(remaining)} remaining`}
              </span>
            </div>
            {recording.importActive && (
              <button className="button" onClick={recording.cancelImport}>
                Cancel transcription
              </button>
            )}
          </>
        )}
      </div>
      {!processing && session && (
        <div className="notice">
          <span>
            {session.state === 'complete'
              ? 'Saved import'
              : 'Unfinished import'}{' '}
            · {session.title}
          </span>
          <button
            className="button small-button"
            disabled={locked}
            onClick={() => open(session.id)}
          >
            Open transcription
          </button>
        </div>
      )}
      <p className="muted text-sm">
        PCM WAV files are read in blocks. Other formats are decoded using your
        browser’s audio support.
      </p>
    </section>
  )
}
