import {
  Clipboard,
  Download,
  FileAudio,
  FileText,
  List,
  Save,
  Upload,
} from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { Phase } from '../../hooks/useRecording'
import type { Session, Settings } from '../../types'
import { clock, countWords } from '../../utils/time'
import { spokenText } from '../../utils/transcript'

interface Props {
  session?: Session
  settings: Settings
  partial: string
  phase: Phase
  pending: number
  edit: (id: string, text: string) => void
  format: () => void
  summarize?: () => void
  copy: () => void
  save: () => void
  openExport: (selection?: string) => void
  openImport: () => void
  retry: () => void
  saved: string
}

export const Editor = memo(function Editor({
  session,
  settings,
  partial,
  phase,
  pending,
  edit,
  format,
  summarize,
  copy,
  save,
  openExport,
  openImport,
  retry,
  saved,
}: Props) {
  const scroll = useRef<HTMLDivElement>(null)
  const scrolling = useRef(true)
  const [editing, setEditing] = useState<string>()
  const selection = useRef('')
  const sessionId = session?.id
  const segments = session?.segments
  const statistics = useMemo(() => {
    const text = spokenText(segments ?? [])
    return { words: countWords(text), chars: [...text].length }
  }, [segments])
  const rows = useMemo(
    () =>
      segments?.map((segment) => (
        <div
          className={`segment ${segment.paragraph ? 'paragraph-start' : ''}`}
          key={segment.id}
        >
          {settings.timestamps && (
            <time dateTime={`PT${segment.start}S`}>{clock(segment.start)}</time>
          )}
          {editing === segment.id ? (
            <textarea
              autoFocus
              aria-label={`Edit text at ${clock(segment.start)}`}
              rows={1}
              onFocus={(event) => {
                if (!('fieldSizing' in event.currentTarget.style))
                  event.currentTarget.style.height =
                    event.currentTarget.scrollHeight + 'px'
              }}
              onBlur={() => setEditing(undefined)}
              onSelect={(event) => {
                const { value, selectionStart, selectionEnd } =
                  event.currentTarget
                selection.current = value
                  .slice(selectionStart, selectionEnd)
                  .trim()
              }}
              value={segment.text}
              onChange={(event) => edit(segment.id, event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') event.currentTarget.blur()
              }}
            />
          ) : (
            <div
              className="segment-text"
              tabIndex={0}
              role="textbox"
              aria-readonly="true"
              aria-label={`Transcript at ${clock(segment.start)}. Press Enter to edit.`}
              onDoubleClick={() => setEditing(segment.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === 'F2') {
                  event.preventDefault()
                  setEditing(segment.id)
                }
              }}
            >
              {segment.text || 'Empty segment'}
              <button
                className="segment-edit"
                type="button"
                aria-label={`Edit segment at ${clock(segment.start)}`}
                onClick={() => setEditing(segment.id)}
              >
                Edit
              </button>
            </div>
          )}
        </div>
      )),
    [segments, settings.timestamps, editing, edit],
  )
  const isActive = ['recording', 'paused', 'finishing', 'importing'].includes(
    phase,
  )
  const recovered =
    session?.state === 'unfinished' && !isActive && phase !== 'preparing'

  useEffect(() => {
    scrolling.current = true
    setEditing(undefined)
    selection.current = ''
  }, [sessionId])
  useEffect(() => {
    const element = scroll.current
    if (element && scrolling.current && settings.autoScroll && !editing)
      element.scrollTop = element.scrollHeight
  }, [segments, partial, settings.autoScroll, editing])

  function selectedText() {
    const current = window.getSelection()
    if (current?.anchorNode && scroll.current?.contains(current.anchorNode))
      return current.toString().trim() || selection.current
    return selection.current
  }

  return (
    <section className="editor" aria-label="Transcription">
      <div className="editor-heading">
        <h2>
          <FileAudio size={17} /> Transcription
        </h2>
        <div className="editor-state">
          {recovered ? (
            <button className="button small-button" onClick={retry}>
              Retry pending audio
            </button>
          ) : (
            <span className="save-state">
              <i />
              {saved}
            </span>
          )}
        </div>
      </div>
      <div
        ref={scroll}
        className="editor-scroll"
        style={{ fontSize: settings.fontSize }}
        tabIndex={0}
        aria-label="Transcript text"
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
          scrolling.current = scrollHeight - scrollTop - clientHeight < 48
        }}
        onPointerDown={() => {
          selection.current = ''
        }}
      >
        {!segments?.length && !partial ? (
          <div className="editor-empty">
            <span className="empty-icon">
              <FileAudio size={27} strokeWidth={1.5} />
            </span>
            <strong>
              {isActive
                ? pending
                  ? 'Transcribing audio'
                  : phase === 'paused'
                    ? 'Recording paused'
                    : 'Waiting for speech'
                : 'No transcription yet'}
            </strong>
            <p>
              {isActive
                ? 'Recognized speech will appear here.'
                : 'Start a recording or import an audio file.'}
            </p>
            {!isActive && phase === 'idle' && (
              <button className="button subtle-button" onClick={openImport}>
                <Upload size={15} /> Import audio
              </button>
            )}
          </div>
        ) : (
          <div className="transcript-content">
            {rows}
            {partial && (
              <p className="partial">
                <span>Provisional</span>
                {partial}
              </p>
            )}
          </div>
        )}
      </div>
      <div className="editor-footer">
        <div className="counts">
          <span>
            {statistics.words.toLocaleString()}{' '}
            {statistics.words === 1 ? 'word' : 'words'}
          </span>
          <span>{statistics.chars.toLocaleString()} characters</span>
        </div>
        <div className="editor-actions">
          {session?.state === 'complete' && phase === 'idle' && (
            <button
              className="button subtle-button"
              disabled={!statistics.chars}
              onClick={() => {
                selection.current = ''
                format()
              }}
            >
              <List size={15} /> <span>Format</span>
            </button>
          )}
          {summarize && session?.state === 'complete' && phase === 'idle' && (
            <button
              className="button subtle-button"
              disabled={!statistics.chars}
              onClick={summarize}
            >
              <FileText size={15} /> <span>Summarize</span>
            </button>
          )}
          <button
            className="button subtle-button"
            onClick={copy}
            disabled={!statistics.chars}
          >
            <Clipboard size={15} /> <span>Copy</span>
          </button>
          <button
            className="button subtle-button"
            onClick={save}
            disabled={!session}
          >
            <Save size={15} /> <span>Save</span>
          </button>
          <button
            className="button export-button"
            onPointerDown={() => {
              selection.current = selectedText()
            }}
            onClick={() => openExport(selectedText())}
            disabled={!session}
          >
            <Download size={15} /> <span>Export</span>
          </button>
        </div>
      </div>
    </section>
  )
})
