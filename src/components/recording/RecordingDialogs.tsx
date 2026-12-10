import { Activity, Download, Tag } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'
import type { Diagnostics } from '../../hooks/useTranscription'
import { getModel } from '../../services/modelService'
import type { Profile, Session } from '../../types'
import { languageName } from '../../utils/languages'
import { clock } from '../../utils/time'
import { Modal, Select } from '../layout/Controls'

function DetailsList({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return (
    <dl className="diagnostics">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function DeleteRecordingDialog({
  session,
  close,
  confirm,
}: {
  session: Session
  close: () => void
  confirm: () => void
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  const descriptionId = useId()
  return (
    <Modal
      title="Delete recording"
      close={close}
      describedBy={descriptionId}
      initialFocus={cancel}
    >
      <p id={descriptionId} className="muted text-sm [overflow-wrap:anywhere]">
        Delete “{session.title || 'Untitled recording'}”? This removes the
        transcript and any saved audio from this device.
      </p>
      <div className="dialog-actions">
        <button ref={cancel} type="button" className="button" onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="button danger-button"
          onClick={confirm}
        >
          Delete recording
        </button>
      </div>
    </Modal>
  )
}

export function DiagnosticsDialog({
  profile,
  diagnostics,
  factor,
  close,
  openModels,
}: {
  profile?: Profile
  diagnostics: Diagnostics
  factor: number
  close: () => void
  openModels: () => void
}) {
  return (
    <Modal title="Transcription diagnostics" close={close}>
      <DetailsList
        rows={[
          [
            'Active model',
            profile ? `Whisper ${getModel(profile.model).name}` : 'None loaded',
          ],
          ['Inference device', profile ? profile.device.toUpperCase() : 'Idle'],
          ['Precision', profile?.precision.toUpperCase() ?? '—'],
          ['Audio processed', clock(diagnostics.processed)],
          ['Inference duration', `${diagnostics.inference.toFixed(2)} s`],
          ['Real-time factor', factor ? `${factor.toFixed(2)}×` : '—'],
          [
            'Pending audio',
            `${diagnostics.pending} chunks · ${clock(diagnostics.queuedSeconds)}`,
          ],
        ]}
      />
      <div className="dialog-actions">
        <button type="button" className="button" onClick={openModels}>
          <Activity size={16} /> AI models
        </button>
      </div>
    </Modal>
  )
}

export function RecordingDetailsDialog({
  session,
  locked,
  close,
  saveTags,
  downloadAudio,
}: {
  session: Session
  locked: boolean
  close: () => void
  saveTags: (tags: string[]) => void
  downloadAudio: () => void
}) {
  const [tags, setTags] = useState(() => session.tags.join(', '))

  return (
    <Modal title="Recording details" close={close}>
      <DetailsList
        rows={[
          ['Created', new Date(session.created).toLocaleString()],
          ['Modified', new Date(session.updated).toLocaleString()],
          ['Duration', clock(session.duration)],
          [
            'Recognition',
            languageName(session.detectedLanguage ?? session.language),
          ],
          ['Model', `Whisper ${getModel(session.profile.model).name}`],
        ]}
      />
      <form
        className="dialog-form detail-form"
        onSubmit={(event) => {
          event.preventDefault()
          saveTags(
            [
              ...new Set(
                tags
                  .split(',')
                  .map((tag) => tag.trim())
                  .filter(Boolean),
              ),
            ].slice(0, 20),
          )
        }}
      >
        <label className="form-field">
          <span className="flex items-center gap-2">
            <Tag size={15} /> Tags
          </span>
          <input
            value={tags}
            onChange={(event) => setTags(event.target.value)}
            placeholder="Separate tags with commas"
            maxLength={250}
          />
        </label>
        <div className="dialog-actions">
          {session.retainAudio && (
            <button
              type="button"
              disabled={locked}
              className="button"
              onClick={downloadAudio}
            >
              <Download size={15} /> Download audio
            </button>
          )}
          <button type="submit" className="button primary-button">
            Save details
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function RecoverRecordingDialog({
  original,
  current,
  close,
  retry,
}: {
  original: Profile
  current: Profile
  close: () => void
  retry: (profile?: Profile) => void
}) {
  const [useCurrent, setUseCurrent] = useState(false)

  return (
    <Modal title="Recover recording" close={close}>
      <form
        className="dialog-form"
        onSubmit={(event) => {
          event.preventDefault()
          retry(useCurrent ? current : undefined)
        }}
      >
        <p className="muted text-sm">
          Resume transcription for any audio that was saved before the
          interruption.
        </p>
        <label className="form-field">
          Recovery model
          <Select
            value={useCurrent ? 'current' : 'original'}
            onChange={(event) =>
              setUseCurrent(event.target.value === 'current')
            }
          >
            <option value="original">
              Original · {getModel(original.model).name} ·{' '}
              {original.device.toUpperCase()}
            </option>
            <option value="current">
              Current · {getModel(current.model).name} ·{' '}
              {current.device.toUpperCase()}
            </option>
          </Select>
        </label>
        <div className="dialog-actions">
          <button className="button primary-button" type="submit">
            Retry pending audio
          </button>
        </div>
      </form>
    </Modal>
  )
}
