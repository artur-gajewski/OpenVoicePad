import { AudioLines, Menu, Settings2 } from 'lucide-react'
import type { Device } from '../../types'
import { IconButton } from './Controls'
import { navigation, type Page } from './navigation'

interface Props {
  page: Page
  device: Device
  engineActive: boolean
  returnToRecording: boolean
  navigate: (page: Page) => void
  openNavigation: () => void
}

export function AppHeader({
  page,
  device,
  engineActive,
  returnToRecording,
  navigate,
  openNavigation,
}: Props) {
  return (
    <header className="topbar">
      <div className="topbar-location">
        <IconButton
          className="menu-toggle"
          label="Open navigation"
          onClick={openNavigation}
        >
          <Menu size={21} />
        </IconButton>
        <span className="mobile-mark">
          <AudioLines size={17} />
        </span>
        <span>{navigation[page].label}</span>
      </div>
      <div className="topbar-actions">
        {returnToRecording && (
          <button
            type="button"
            className="button small-button"
            onClick={() => navigate('record')}
          >
            Return to recording
          </button>
        )}
        <button
          type="button"
          className="engine-label"
          title="Manage AI models"
          onClick={() => navigate('models')}
        >
          <i />{' '}
          <span>
            {device === 'webgpu' ? 'WebGPU' : 'WASM'}{' '}
            {engineActive ? 'active' : 'available'}
          </span>
        </button>
        <span className="toolbar-divider" aria-hidden="true" />
        <IconButton
          label="Application settings"
          onClick={() => navigate('settings')}
        >
          <Settings2 size={18} />
        </IconButton>
      </div>
    </header>
  )
}
