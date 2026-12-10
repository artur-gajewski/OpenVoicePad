import { useCallback, useEffect, useState } from 'react'
import workletUrl from '../audio/capture.worklet?worker&url'
import type { Settings } from '../types'

export function useMicrophone() {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const refresh = useCallback(async () => {
    try {
      const all = (await navigator.mediaDevices?.enumerateDevices()) ?? []
      setDevices(
        all.filter(
          (device) =>
            device.kind === 'audioinput' &&
            device.deviceId &&
            device.deviceId !== 'default',
        ),
      )
    } catch {
      setDevices([])
    }
  }, [])
  useEffect(() => {
    void refresh()
    navigator.mediaDevices?.addEventListener('devicechange', refresh)
    return () =>
      navigator.mediaDevices?.removeEventListener('devicechange', refresh)
  }, [refresh])
  return { devices, refresh }
}

export function microphoneError(error: unknown) {
  const named = error as DOMException
  if (
    ['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(
      named?.name,
    )
  ) {
    return 'Microphone access was denied. Allow microphone access in browser site settings, then try again.'
  }
  if (
    [
      'NotFoundError',
      'OverconstrainedError',
      'NotReadableError',
      'AbortError',
    ].includes(named?.name)
  ) {
    return 'The selected microphone could not be opened. Check the connection or choose another input.'
  }
  return error instanceof Error
    ? error.message
    : 'Could not start the microphone. Check browser permissions and try again.'
}

export async function openMicrophone(
  context: AudioContext,
  options: Settings,
  receive: (pcm: Float32Array<ArrayBuffer>) => void,
  interrupted: (message: string) => void,
) {
  let stream: MediaStream | undefined
  let node: AudioWorkletNode | undefined
  let active = false
  let closing = false
  let lastAudio = 0
  const waiting = new Map<number, () => void>()
  let sequence = 0

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(options.microphone
          ? { deviceId: { exact: options.microphone } }
          : {}),
        channelCount: { ideal: 1 },
        noiseSuppression: options.noiseSuppression,
        autoGainControl: true,
        echoCancellation: true,
      },
    })
    if (!context.audioWorklet)
      throw new Error(
        'AudioWorklet is unavailable. Use a recent browser over HTTPS.',
      )
    await context.audioWorklet.addModule(workletUrl)
    node = new AudioWorkletNode(context, 'openvoicepad-capture', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    })
    const source = context.createMediaStreamSource(stream)
    source.connect(node).connect(context.destination)
    const track = stream.getAudioTracks()[0]
    const worklet = node
    worklet.port.onmessage = ({ data }) => {
      if (data.type === 'audio') {
        lastAudio = performance.now()
        receive(data.pcm)
      } else if (data.type === 'flushed') waiting.get(data.id)?.()
    }
    const report = (message: string) => {
      if (!closing) interrupted(message)
    }
    const lost = () =>
      report(
        'The microphone disconnected. Captured audio will finish processing.',
      )
    track.addEventListener('ended', lost)
    worklet.addEventListener('processorerror', () =>
      report(
        'Audio capture stopped unexpectedly. Captured audio will finish processing.',
      ),
    )
    const health = window.setInterval(() => {
      if (
        active &&
        (context.state !== 'running' ||
          track.muted ||
          performance.now() - lastAudio > 2400)
      ) {
        report(
          'The browser suspended microphone capture. Keep OpenVoicePad visible and your device unlocked, then resume.',
        )
      }
    }, 1000)

    async function flush(type: 'pause' | 'stop') {
      active = false
      const id = ++sequence
      if (context.state !== 'running') {
        worklet.port.postMessage({ type, id })
        return
      }
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => {
          waiting.delete(id)
          report(
            'The microphone did not respond while flushing. The last audio block may be incomplete.',
          )
          resolve()
        }, 1000)
        waiting.set(id, () => {
          clearTimeout(timer)
          waiting.delete(id)
          resolve()
        })
        worklet.port.postMessage({ type, id })
      })
    }

    return {
      async start() {
        await context.resume()
        track.enabled = true
        lastAudio = performance.now()
        active = true
        worklet.port.postMessage({ type: 'start', gain: options.sensitivity })
      },
      async pause() {
        await flush('pause')
        track.enabled = false
      },
      async close() {
        if (closing) return
        await flush('stop')
        closing = true
        clearInterval(health)
        track.removeEventListener('ended', lost)
        stream?.getTracks().forEach((item) => item.stop())
        source.disconnect()
        worklet.disconnect()
        worklet.port.close()
        await context.close()
      },
    }
  } catch (error) {
    node?.disconnect()
    stream?.getTracks().forEach((track) => track.stop())
    await context.close().catch(() => undefined)
    throw error
  }
}

export type Microphone = Awaited<ReturnType<typeof openMicrophone>>
