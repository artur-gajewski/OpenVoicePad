import type { ReactNode } from 'react'
import { Trash2 } from 'lucide-react'
import type { ModelManager } from '../../hooks/useModelManager'
import { formats } from '../../services/exportService'
import { models } from '../../services/modelService'
import type { Settings } from '../../types'
import { Select } from '../layout/Controls'
import { ViewHeading } from '../layout/ViewHeading'
import { LanguageSelect, MicSelect } from '../recording/Inputs'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="setting-field">
      <span>{label}</span>
      {children}
    </label>
  )
}

function Toggle({
  label,
  value,
  change,
}: {
  label: string
  value: boolean
  change: (value: boolean) => void
}) {
  return (
    <label className="setting-field">
      <span>{label}</span>
      <input
        type="checkbox"
        className="switch"
        checked={value}
        onChange={(event) => change(event.target.checked)}
      />
    </label>
  )
}

function Slider({
  label,
  value,
  change,
  min,
  max,
  step,
  unit = '',
}: {
  label: string
  value: number
  change: (value: number) => void
  min: number
  max: number
  step: number
  unit?: string
}) {
  return (
    <label className="setting-field">
      <span>{label}</span>
      <span className="range-value">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => change(event.target.valueAsNumber)}
        />
        <output>
          {value}
          {unit}
        </output>
      </span>
    </label>
  )
}

export function SettingsView({
  settings: s,
  update,
  devices,
  manager,
  locked,
  clear,
}: {
  settings: Settings
  update: (values: Partial<Settings>) => void
  devices: MediaDeviceInfo[]
  manager: ModelManager
  locked: boolean
  clear: () => void
}) {
  const turbo = manager.profile.model === 'turbo' && s.model !== 'auto'

  return (
    <section className="view-stack">
      <ViewHeading
        title="Settings"
        description="Preferences are saved on this device."
      />
      <div className="settings-grid">
        <fieldset className="settings-block" disabled={locked}>
          <legend>AI recognition</legend>
          <Field label="Whisper model">
            <Select
              value={s.model}
              onChange={(event) =>
                update({ model: event.target.value as Settings['model'] })
              }
            >
              <option value="auto">Automatic selection</option>
              {models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.name} · {model.mode}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Inference device">
            <Select
              value={s.device}
              onChange={(event) =>
                update({ device: event.target.value as Settings['device'] })
              }
            >
              <option value="auto">Automatic</option>
              <option value="webgpu" disabled={!manager.hardware.gpu}>
                WebGPU
              </option>
              <option value="wasm">WASM</option>
            </Select>
          </Field>
          <Field label="Precision">
            <Select
              value={s.precision}
              onChange={(event) =>
                update({
                  precision: event.target.value as Settings['precision'],
                })
              }
            >
              <option value="auto">Automatic</option>
              <option value="q8">Q8 · 8-bit</option>
              <option value="q4">Q4 · 4-bit</option>
              <option
                value="q4f16"
                disabled={
                  !manager.hardware.fp16 || manager.profile.device !== 'webgpu'
                }
              >
                Q4F16 · 4-bit with FP16
              </option>
            </Select>
          </Field>
          <Field label="Language">
            <LanguageSelect
              model={manager.profile.model}
              value={s.language}
              change={(language) => update({ language })}
            />
          </Field>
          <Field label="Recognition task">
            <Select
              value={s.task}
              onChange={(event) =>
                update({ task: event.target.value as Settings['task'] })
              }
            >
              <option value="transcribe">Transcribe</option>
              <option value="translate" disabled={turbo}>
                Translate to English
              </option>
            </Select>
          </Field>
          {turbo && (
            <p className="setting-note">
              Large V3 Turbo supports transcription only. Select another model
              for translation.
            </p>
          )}
        </fieldset>
        <fieldset className="settings-block" disabled={locked}>
          <legend>Audio capture</legend>
          <Field label="Microphone">
            <MicSelect
              devices={devices}
              value={s.microphone}
              change={(microphone) => update({ microphone })}
            />
          </Field>
          <Slider
            label="Input sensitivity"
            value={s.sensitivity}
            change={(sensitivity) => update({ sensitivity })}
            min={0.25}
            max={3}
            step={0.25}
            unit="×"
          />
          <Toggle
            label="Noise suppression"
            value={s.noiseSuppression}
            change={(noiseSuppression) => update({ noiseSuppression })}
          />
          <Toggle
            label="Voice activity detection"
            value={s.vad}
            change={(vad) => update({ vad })}
          />
          <Slider
            label="Silence threshold"
            value={s.silenceThreshold}
            change={(silenceThreshold) => update({ silenceThreshold })}
            min={0.002}
            max={0.05}
            step={0.001}
          />
          <Slider
            label="Chunk duration"
            value={s.chunkSeconds}
            change={(chunkSeconds) => update({ chunkSeconds })}
            min={5}
            max={15}
            step={1}
            unit=" s"
          />
          <Slider
            label="Chunk overlap"
            value={s.overlap}
            change={(overlap) => update({ overlap })}
            min={0}
            max={3}
            step={0.1}
            unit=" s"
          />
          <Toggle
            label="Save original audio"
            value={s.retainAudio}
            change={(retainAudio) => update({ retainAudio })}
          />
          <p className="setting-note">
            Mobile browsers may suspend capture when the app is in the
            background or the screen locks.
          </p>
        </fieldset>
        <fieldset className="settings-block">
          <legend>Transcription</legend>
          <Toggle
            label="Show timestamps"
            value={s.timestamps}
            change={(timestamps) => update({ timestamps })}
          />
          <Toggle
            label="Automatic paragraphs"
            value={s.paragraphs}
            change={(paragraphs) => update({ paragraphs })}
          />
          <Slider
            label="Paragraph silence"
            value={s.paragraphSilence}
            change={(paragraphSilence) => update({ paragraphSilence })}
            min={0.5}
            max={8}
            step={0.5}
            unit=" s"
          />
          <Toggle
            label="Automatic scrolling"
            value={s.autoScroll}
            change={(autoScroll) => update({ autoScroll })}
          />
          <Toggle
            label="Autosave changes"
            value={s.autosave}
            change={(autosave) => update({ autosave })}
          />
          <Field label="Default export">
            <Select
              value={s.exportFormat}
              onChange={(event) =>
                update({
                  exportFormat: event.target.value as Settings['exportFormat'],
                })
              }
            >
              {formats.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.label}
                </option>
              ))}
            </Select>
          </Field>
        </fieldset>
        <fieldset className="settings-block">
          <legend>Appearance</legend>
          <Field label="Theme">
            <Select
              value={s.theme}
              onChange={(event) =>
                update({ theme: event.target.value as Settings['theme'] })
              }
            >
              <option value="dark">Dark</option>
              <option value="light">Light</option>
              <option value="system">System</option>
            </Select>
          </Field>
          <Slider
            label="Transcription font"
            value={s.fontSize}
            change={(fontSize) => update({ fontSize })}
            min={14}
            max={24}
            step={1}
            unit=" px"
          />
          <Field label="Layout density">
            <Select
              value={s.density}
              onChange={(event) =>
                update({ density: event.target.value as Settings['density'] })
              }
            >
              <option value="comfortable">Comfortable</option>
              <option value="compact">Compact</option>
            </Select>
          </Field>
        </fieldset>
      </div>
      <div className="privacy-row">
        <div>
          <h2>Local data</h2>
          <p>
            Delete recordings, saved audio, settings and downloaded models from
            this device.
          </p>
        </div>
        <button
          className="button danger-button"
          disabled={locked}
          onClick={clear}
        >
          <Trash2 size={16} /> Delete local data
        </button>
      </div>
    </section>
  )
}
