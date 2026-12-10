import type { ModelManager } from '../../hooks/useModelManager'
import { getModel, sizeLabel } from '../../services/modelService'
import type { Profile } from '../../types'

interface Props {
  manager: ModelManager
  locked: boolean
  useFallback: (profile: Profile) => void
  compact?: boolean
}

export function ModelPreparation({
  manager,
  locked,
  useFallback,
  compact = false,
}: Props) {
  const { busy, fallback, progress, slowLoad, loading, cancel } = manager
  if (busy) {
    const title = (
      <strong>
        {getModel(busy.model).name} ·{' '}
        {loading || (compact ? 'Preparing model' : 'Checking local files')}
      </strong>
    )
    const cancelButton = (
      <button
        type="button"
        className="button small-button"
        onClick={() => cancel()}
      >
        Cancel
      </button>
    )
    const fallbackButton = (
      <button
        type="button"
        className="button small-button"
        onClick={() => cancel(true)}
      >
        Show fallback
      </button>
    )
    const progressBar = (
      <progress
        max={progress ? Math.max(1, progress.total) : undefined}
        value={progress?.loaded}
        aria-label="Model preparation"
      />
    )

    if (compact) {
      return (
        <div className="notice compact-progress" role="status">
          <div className="min-w-0">
            {title}
            {progressBar}
            {slowLoad && (
              <small>Model startup is taking longer than usual.</small>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {slowLoad && fallbackButton}
            {cancelButton}
          </div>
        </div>
      )
    }

    return (
      <div className="notice model-progress" role="status">
        <div className="progress-info">
          {title}
          {cancelButton}
        </div>
        {progressBar}
        {progress && (
          <small>
            {Math.round(progress.loaded / 1e6)} MB /{' '}
            {sizeLabel(Math.round(progress.total / 1e6))}
            {progress.file ? ` · ${progress.file.split('/').at(-1)}` : ''}
          </small>
        )}
        {slowLoad && (
          <div className="progress-info">
            <span>Model startup is taking longer than usual.</span>
            {fallbackButton}
          </div>
        )}
      </div>
    )
  }

  if (!fallback) return null
  return (
    <div className="notice">
      <span>
        {compact ? 'Try' : 'Suggested fallback:'} Whisper{' '}
        {getModel(fallback.model).name} on WASM.
      </span>
      <button
        type="button"
        className="button small-button"
        disabled={locked}
        onClick={() => useFallback(fallback)}
      >
        Use fallback
      </button>
    </div>
  )
}
