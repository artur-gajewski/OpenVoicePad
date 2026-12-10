import {
  Activity,
  AudioLines,
  Circle,
  Mic,
  Pause,
  Play,
  Square,
} from 'lucide-react'
import type { Recording } from '../../hooks/useRecording'
import { clock } from '../../utils/time'
import { Waveform } from '../waveform/Waveform'
import { IconButton } from '../layout/Controls'

export function Transport({
  recording,
  savedDuration,
  ready,
  disabled,
  showDiagnostics,
}: {
  recording: Recording
  savedDuration?: number
  ready: boolean
  disabled: boolean
  showDiagnostics: () => void
}) {
  const { phase, duration, level, waveform, diagnostics } = recording
  const live = phase === 'recording'
  const paused = phase === 'paused'
  const stopping = phase === 'finishing'
  const hasMic = live || paused || (stopping && !recording.importActive)
  const status = live
    ? 'Microphone active'
    : paused
      ? 'Recording paused'
      : stopping
        ? 'Finishing transcription'
        : phase === 'preparing'
          ? 'Preparing Whisper'
          : savedDuration !== undefined
            ? 'Microphone idle'
            : 'Microphone ready'
  const time = hasMic ? duration : (savedDuration ?? 0)

  return (
    <section className="transport" aria-label="Recording controls">
      <div className="wave-area">
        <Waveform samples={waveform} active={live} />
      </div>
      <div className="transport-body">
        <div className="transport-readout">
          <time>{clock(time)}</time>
          <span className={live ? 'live-text' : ''}>
            <Mic size={13} />
            {status}
          </span>
        </div>
        <div className="transport-actions">
          <IconButton
            label={paused ? 'Resume recording' : 'Pause recording'}
            className="round-button"
            disabled={!live && !paused}
            onClick={() =>
              void (paused ? recording.resume() : recording.pause())
            }
          >
            {paused ? <Play size={18} /> : <Pause size={18} />}
          </IconButton>
          <button
            type="button"
            className={`record-button ${live || paused ? 'recording' : ''}`}
            aria-label={hasMic ? 'Stop recording' : 'Start recording'}
            title={hasMic ? 'Stop recording' : 'Start recording'}
            disabled={
              phase === 'preparing' ||
              stopping ||
              disabled ||
              (!hasMic && !ready)
            }
            onClick={() => void (hasMic ? recording.stop() : recording.start())}
          >
            {hasMic ? (
              <Square size={20} fill="currentColor" />
            ) : (
              <Circle size={23} fill="currentColor" strokeWidth={0} />
            )}
          </button>
          <IconButton
            label="Transcription diagnostics"
            className="round-button"
            onClick={showDiagnostics}
          >
            <Activity size={18} />
          </IconButton>
        </div>
        <div className="level-readout">
          <div
            className="meter"
            role="meter"
            aria-label="Microphone input level"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(level * 100)}
          >
            {Array.from({ length: 10 }, (_, index) => (
              <i key={index} className={level * 10 > index ? 'meter-on' : ''} />
            ))}
          </div>
          <span>
            <AudioLines size={13} /> Input level
          </span>
        </div>
      </div>
      {(diagnostics.queuedSeconds > 20 ||
        (diagnostics.speechSeconds > 20 &&
          diagnostics.inference / diagnostics.speechSeconds > 1)) && (
        <div className="queue-note" role="status">
          Transcription is behind by {Math.ceil(diagnostics.queuedSeconds)} s.
          Audio is buffered locally.
        </div>
      )}
    </section>
  )
}
