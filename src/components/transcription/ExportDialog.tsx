import { useState } from 'react'
import { Download } from 'lucide-react'
import type { ExportFormat, Session, Settings } from '../../types'
import { exportSession, formats } from '../../services/exportService'
import { Modal, Select } from '../layout/Controls'

export function ExportDialog({
  sessions,
  selected,
  settings,
  close,
  notify,
}: {
  sessions: Session[]
  selected?: string
  settings: Settings
  close: () => void
  notify: (message: string) => void
}) {
  const [format, setFormat] = useState(settings.exportFormat)
  const [title, setTitle] = useState(true)
  const [metadata, setMetadata] = useState(false)
  const [timestamps, setTimestamps] = useState(settings.timestamps)
  const [paragraphs, setParagraphs] = useState(true)
  const [selection, setSelection] = useState(false)
  const [exporting, setExporting] = useState(false)
  const subtitles = format === 'srt' || format === 'vtt'

  async function submit() {
    setExporting(true)
    try {
      for (const session of sessions) {
        const completed = await exportSession(
          session,
          {
            format,
            title: format !== 'srt' && title,
            metadata: format !== 'srt' && metadata,
            timestamps,
            paragraphs,
            selected: selection && !subtitles ? selected : undefined,
          },
          sessions.length === 1,
        )
        if (!completed) return
      }
      close()
      notify(
        sessions.length > 1
          ? `Downloaded ${sessions.length} transcriptions.`
          : 'Transcription exported.',
      )
    } catch (error) {
      notify(
        `Could not export the transcription. ${error instanceof Error ? error.message : 'Try again.'}`,
      )
    } finally {
      setExporting(false)
    }
  }

  return (
    <Modal
      title={
        sessions.length > 1
          ? `Export ${sessions.length} recordings`
          : 'Export transcription'
      }
      close={close}
    >
      <form
        className="dialog-form"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <label className="form-field">
          File format
          <Select
            value={format}
            onChange={(event) => setFormat(event.target.value as ExportFormat)}
          >
            {formats.map((item) => (
              <option value={item.id} key={item.id}>
                {item.label}
              </option>
            ))}
          </Select>
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={title && format !== 'srt'}
            disabled={format === 'srt'}
            onChange={(event) => setTitle(event.target.checked)}
          />{' '}
          Include title
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={metadata && format !== 'srt'}
            disabled={format === 'srt'}
            onChange={(event) => setMetadata(event.target.checked)}
          />{' '}
          Include metadata
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={subtitles || (timestamps && !selection)}
            disabled={subtitles || selection}
            onChange={(event) => setTimestamps(event.target.checked)}
          />{' '}
          Include timestamps
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={paragraphs}
            onChange={(event) => setParagraphs(event.target.checked)}
          />{' '}
          Preserve paragraphs
        </label>
        {selected && !subtitles && (
          <label className="checkbox">
            <input
              type="checkbox"
              checked={selection}
              onChange={(event) => setSelection(event.target.checked)}
            />{' '}
            Selected text only
          </label>
        )}
        {sessions.length > 1 && (
          <p className="muted text-sm">
            Each recording downloads as a separate file. Your browser may ask to
            allow multiple downloads.
          </p>
        )}
        <div className="dialog-actions">
          <button
            type="button"
            className="button subtle-button"
            onClick={close}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="button primary-button"
            disabled={exporting}
          >
            <Download size={15} /> Export
          </button>
        </div>
      </form>
    </Modal>
  )
}
