import { Check, Cpu, Download, HardDrive, Trash2 } from 'lucide-react'
import type { ModelManager } from '../../hooks/useModelManager'
import {
  chooseProfile,
  getModel,
  models,
  profileKey,
  sizeLabel,
} from '../../services/modelService'
import type { Profile, Settings } from '../../types'
import { IconButton } from '../layout/Controls'
import { ViewHeading } from '../layout/ViewHeading'
import { ModelPreparation } from './ModelPreparation'

export function ModelsView({
  manager,
  settings,
  update,
  locked,
  factor,
  useFallback,
}: {
  manager: ModelManager
  settings: Settings
  update: (settings: Partial<Settings>) => void
  locked: boolean
  factor: number
  useFallback: (profile: Profile) => void
}) {
  const { hardware, loaded, cache, offline, busy } = manager
  const profiles = models.map(
    (model) =>
      [
        model,
        manager.profile.model === model.id
          ? manager.profile
          : chooseProfile(settings, hardware, model.id),
      ] as const,
  )
  const disabled = Boolean(busy || locked)

  async function use(profile: Profile) {
    if (await manager.prepare(profile))
      update({
        model: profile.model,
        ...(profile.model === 'turbo' ? { task: 'transcribe' } : {}),
      })
  }

  return (
    <section className="view-stack">
      <ViewHeading
        title="AI models"
        description="Download Whisper models for local transcription and offline use."
      />
      <div className="info-strip">
        <div>
          <Cpu size={18} />
          <span>
            <strong>
              {loaded
                ? loaded.device === 'webgpu'
                  ? 'WebGPU active'
                  : 'WASM active'
                : hardware.gpu
                  ? 'WebGPU available'
                  : 'WASM available'}
            </strong>
            <small>
              {loaded
                ? `${getModel(loaded.model).name} · ${loaded.precision.toUpperCase()}`
                : 'No model loaded'}
            </small>
          </span>
        </div>
        <div>
          <HardDrive size={18} />
          <span>
            <strong>
              {offline ? 'Offline app cached' : 'Offline app unavailable'}
            </strong>
            <small>
              {factor
                ? `Inference time / audio time: ${factor.toFixed(2)}×`
                : 'No performance sample yet'}
            </small>
          </span>
        </div>
      </div>
      <ModelPreparation
        manager={manager}
        locked={locked}
        useFallback={useFallback}
      />
      <div className="table-box">
        <table className="data-table models-table">
          <thead>
            <tr>
              <th>Whisper model</th>
              <th>Parameters</th>
              <th>Download</th>
              <th>Status</th>
              <th aria-label="Model actions" />
            </tr>
          </thead>
          <tbody>
            {profiles.map(([model, profile]) => {
              const cached = manager.isCached(profile)
              const other = Object.entries(cache).some(
                ([key, status]) => key.startsWith(`${model.id}/`) && status,
              )
              const any = manager.cachedFiles.has(model.id)
              const active =
                loaded && profileKey(loaded) === profileKey(profile)
              return (
                <tr key={model.id}>
                  <td>
                    <strong>{model.name}</strong>
                    <small>{model.mode}</small>
                  </td>
                  <td>{model.params}</td>
                  <td>
                    {sizeLabel(model.size[profile.precision])}
                    <small>
                      {profile.precision.toUpperCase()} ·{' '}
                      {profile.device === 'webgpu' ? 'WebGPU' : 'WASM'}
                    </small>
                  </td>
                  <td>
                    <span className={cached ? 'good-label' : 'muted'}>
                      {cached && <Check size={14} />}
                      {cached
                        ? offline
                          ? 'Offline available'
                          : 'Model downloaded'
                        : other
                          ? 'Other precision cached'
                          : any
                            ? 'Partial download'
                            : 'Not downloaded'}
                    </span>
                    {active ? (
                      <small>Loaded</small>
                    ) : manager.profile.model === model.id ? (
                      <small>Selected</small>
                    ) : null}
                  </td>
                  <td>
                    <div className="table-actions">
                      {!cached && (
                        <IconButton
                          label={`Download ${model.name}`}
                          disabled={disabled}
                          onClick={() => void manager.prepare(profile, false)}
                        >
                          <Download size={16} />
                        </IconButton>
                      )}
                      <button
                        className="button small-button"
                        disabled={
                          disabled ||
                          (active && manager.profile.model === model.id)
                        }
                        onClick={() => void use(profile)}
                      >
                        {active && manager.profile.model === model.id
                          ? 'In use'
                          : 'Use model'}
                      </button>
                      {any && (
                        <IconButton
                          label={`Remove ${model.name}`}
                          className="danger-icon"
                          disabled={disabled}
                          onClick={() => {
                            if (
                              window.confirm(
                                `Remove all cached downloads for Whisper ${model.name}?`,
                              )
                            )
                              void manager.remove(model.id)
                          }}
                        >
                          <Trash2 size={16} />
                        </IconButton>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="muted text-sm">
        Sizes are based on the published encoder and decoder files. Large models
        may exceed the memory available to a browser tab.
      </p>
      <details className="detail-box">
        <summary>Hardware details</summary>
        <p>
          WebGPU {hardware.gpu ? 'available' : 'unavailable'} · FP16{' '}
          {hardware.fp16 ? 'supported' : 'unavailable'}
        </p>
        {hardware.features.length > 0 && (
          <p className="muted">{hardware.features.join(', ')}</p>
        )}
      </details>
    </section>
  )
}
