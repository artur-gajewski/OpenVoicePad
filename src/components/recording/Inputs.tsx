import type { ModelId } from '../../types'
import { languages } from '../../utils/languages'
import { Select } from '../layout/Controls'

export function LanguageSelect({
  value,
  change,
  disabled,
  model,
  concise,
}: {
  value: string
  change: (value: string) => void
  disabled?: boolean
  model: ModelId
  concise?: boolean
}) {
  return (
    <Select
      aria-label="Recognition language"
      value={value}
      onChange={(event) => change(event.target.value)}
      disabled={disabled}
    >
      {languages
        .filter(
          (item) =>
            item.code !== 'yue' || model === 'large' || model === 'turbo',
        )
        .map((item) => (
          <option key={item.code} value={item.code}>
            {concise && item.code === 'auto' ? 'Automatic' : item.name}
          </option>
        ))}
    </Select>
  )
}

export function MicSelect({
  devices,
  value,
  change,
  disabled,
}: {
  devices: MediaDeviceInfo[]
  value: string
  change: (value: string) => void
  disabled?: boolean
}) {
  return (
    <Select
      aria-label="Microphone input"
      value={value}
      onChange={(event) => change(event.target.value)}
      disabled={disabled}
    >
      <option value="">Default input</option>
      {value && !devices.some((device) => device.deviceId === value) && (
        <option value={value}>Previously selected input</option>
      )}
      {devices.map((device, index) => (
        <option value={device.deviceId} key={device.deviceId}>
          {device.label || `Microphone ${index + 1}`}
        </option>
      ))}
    </Select>
  )
}
