import { BrainCircuit, Ellipsis, Globe2, Mic, Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { IconButton, Select } from '../components/layout/Controls'
import { LanguageSelect, MicSelect } from '../components/recording/Inputs'
import { Transport } from '../components/recording/Transport'
import { Editor } from '../components/transcription/Editor'
import type { Phase, Recording } from '../hooks/useRecording'
import { models } from '../services/modelService'
import type { ModelId, Session, Settings } from '../types'
import { languageName } from '../utils/languages'
import { shortDate } from '../utils/time'

const phaseLabels: Record<Exclude<Phase, 'idle'>, string> = {
  recording: 'Recording',
  paused: 'Paused',
  finishing: 'Processing',
  preparing: 'Preparing',
  importing: 'Importing',
}

interface Props {
  session?: Session
  recording: Recording
  settings: Settings
  devices: MediaDeviceInfo[]
  model: ModelId
  modelReady: boolean
  modelBusy: boolean
  saved: string
  update: (settings: Partial<Settings>) => void
  rename: (title: string) => void
  edit: (id: string, text: string) => void
  format: () => void
  summarize?: () => void
  copy: () => void
  save: () => void
  openExport: (selection?: string) => void
  openImport: () => void
  retry: () => void
  showDetails: () => void
  showDiagnostics: () => void
  newSession: () => void
}

function RecordingOption({
  icon,
  label,
  children,
}: {
  icon: ReactNode
  label: ReactNode
  children: ReactNode
}) {
  return (
    <div className="record-option">
      {icon}
      <div>
        {label}
        {children}
      </div>
    </div>
  )
}

export function RecordingView({
  session,
  recording,
  settings,
  devices,
  model,
  modelReady,
  modelBusy,
  saved,
  update,
  rename,
  edit,
  format,
  summarize,
  copy,
  save,
  openExport,
  openImport,
  retry,
  showDetails,
  showDiagnostics,
  newSession,
}: Props) {
  const { phase, partial, diagnostics } = recording
  const locked = phase !== 'idle'
  const idleLabel =
    session?.state === 'unfinished'
      ? 'Unfinished'
      : session
        ? 'Saved session'
        : 'Ready to record'
  const statusLabel = phase === 'idle' ? idleLabel : phaseLabels[phase]
  let saveLabel = session ? saved : 'Stored locally'
  if (session && locked) {
    saveLabel = diagnostics.pending
      ? 'Transcribing locally'
      : settings.autosave
        ? 'Autosave on'
        : 'Autosave off'
  }

  return (
    <>
      <div className="record-heading">
        <div className="record-title">
          {session ? (
            <input
              className="title-input"
              aria-label="Recording title"
              value={session.title}
              maxLength={150}
              onChange={(event) => rename(event.target.value)}
              onBlur={() => {
                if (!session.title.trim()) rename('Untitled recording')
              }}
            />
          ) : (
            <h1>New recording</h1>
          )}
          <div className="session-description">
            <span
              className={`session-status ${phase === 'recording' ? 'session-live' : ''}`}
            >
              <i /> {statusLabel}
            </span>
            {session ? (
              <span>
                {shortDate(session.created)} ·{' '}
                {languageName(session.detectedLanguage ?? session.language)}
                {session.task === 'translate' ? ' · English translation' : ''}
              </span>
            ) : (
              <span>
                {settings.task === 'translate'
                  ? 'Translate to English'
                  : 'Microphone transcription'}
              </span>
            )}
          </div>
        </div>
        <div className="record-heading-actions flex items-center gap-2">
          {session && (
            <IconButton
              label="Session details"
              className="outlined-icon"
              onClick={showDetails}
            >
              <Ellipsis size={19} />
            </IconButton>
          )}
          <button
            type="button"
            className="button new-button"
            disabled={locked || !session}
            onClick={newSession}
          >
            <Plus size={16} /> New session
          </button>
        </div>
      </div>
      <div className="record-options">
        <RecordingOption
          icon={<BrainCircuit size={18} />}
          label={<label htmlFor="record-model">Model</label>}
        >
          <Select
            id="record-model"
            value={model}
            disabled={locked || !modelReady}
            onChange={(event) =>
              update({ model: event.target.value as ModelId })
            }
          >
            {models.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </Select>
        </RecordingOption>
        <RecordingOption
          icon={<Globe2 size={18} />}
          label={<span className="option-label">Language</span>}
        >
          <LanguageSelect
            model={model}
            value={settings.language}
            change={(language) => update({ language })}
            disabled={locked}
            concise
          />
        </RecordingOption>
        <RecordingOption
          icon={<Mic size={18} />}
          label={<span className="option-label">Input</span>}
        >
          <MicSelect
            devices={devices}
            value={settings.microphone}
            change={(microphone) => update({ microphone })}
            disabled={locked}
          />
        </RecordingOption>
      </div>
      <Editor
        session={session}
        settings={settings}
        partial={partial}
        phase={phase}
        pending={diagnostics.pending}
        edit={edit}
        format={format}
        summarize={summarize}
        copy={copy}
        save={save}
        openExport={openExport}
        openImport={openImport}
        retry={retry}
        saved={saveLabel}
      />
      <Transport
        recording={recording}
        savedDuration={session?.duration}
        ready={modelReady}
        disabled={modelBusy}
        showDiagnostics={showDiagnostics}
      />
    </>
  )
}
