import { useState } from 'react'

export interface Diagnostics {
  processed: number
  inference: number
  pending: number
  queuedSeconds: number
  speechSeconds: number
}

export const emptyDiagnostics: Diagnostics = {
  processed: 0,
  inference: 0,
  pending: 0,
  queuedSeconds: 0,
  speechSeconds: 0,
}

export function useTranscription() {
  const [partial, setPartial] = useState('')
  const [diagnostics, setDiagnostics] = useState(emptyDiagnostics)
  return { partial, setPartial, diagnostics, setDiagnostics }
}
