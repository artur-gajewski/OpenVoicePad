import {
  BrainCircuit,
  FolderOpen,
  Info,
  Mic,
  Settings2,
  Upload,
} from 'lucide-react'

export const navigation = {
  record: { label: 'Record', icon: Mic },
  library: { label: 'Library', icon: FolderOpen },
  import: { label: 'Import audio', icon: Upload },
  models: { label: 'AI models', icon: BrainCircuit },
  settings: { label: 'Settings', icon: Settings2 },
  about: { label: 'About', icon: Info },
}

export type Page = keyof typeof navigation
