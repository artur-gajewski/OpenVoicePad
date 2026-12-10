import { useEffect, useRef, useState } from 'react'
import { AudioChunker } from '../audio/audioBuffer'
import { openAudio } from '../audio/importAudio'
import { sampleRate } from '../audio/resampler'
import { rms } from '../audio/vad'
import { InferenceQueue } from '../services/inferenceQueue'
import { supportsTask } from '../services/modelService'
import {
  finishJob,
  jobSamples,
  listJobs,
  saveSession,
  storeJob,
} from '../services/storageService'
import type { AudioJob, Chunk, Profile, Session, Settings } from '../types'
import { appendRecognition } from '../utils/transcript'
import type { ModelManager } from './useModelManager'
import {
  microphoneError,
  openMicrophone,
  type Microphone,
} from './useMicrophone'
import {
  emptyDiagnostics,
  useTranscription,
  type Diagnostics,
} from './useTranscription'

export type Phase =
  'idle' | 'preparing' | 'recording' | 'paused' | 'finishing' | 'importing'
const maxQueueSeconds = 30 * 60

interface Run {
  id: string
  session: Session
  options: Settings
  profile: Profile
  chunker: AudioChunker
  queue: InferenceQueue
  writes: Promise<void>
  unstored: AudioJob[]
  stats: Diagnostics
  rawTail: string
  canceled: boolean
  closing: boolean
  storageFailed: boolean
  writesWaiting: number
  pausing?: Promise<void>
  started: number
  microphone?: Microphone
  release: () => void
}

async function originLock() {
  if (!navigator.locks) return () => undefined
  return new Promise<(() => void) | null>((resolve, reject) => {
    void navigator.locks
      .request('openvoicepad-recording', { ifAvailable: true }, (lock) => {
        if (!lock) return resolve(null)
        return new Promise<void>((release) => resolve(release))
      })
      .catch(reject)
  })
}

export function useRecording(
  settings: Settings,
  models: ModelManager,
  getSession: (id: string) => Session | undefined,
  publish: (session: Session, focus?: boolean) => void,
  message: (text: string) => void,
  refreshMics: () => void,
) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [duration, setDuration] = useState(0)
  const [importDuration, setImportDuration] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [level, setLevel] = useState(0)
  const { partial, setPartial, diagnostics, setDiagnostics } =
    useTranscription()
  const run = useRef<Run | null>(null)
  const stranded = useRef<{ id: string; jobs: AudioJob[] } | undefined>(
    undefined,
  )
  const intent = useRef(false)
  const waveform = useRef(new Float32Array(85))
  const phaseRef = useRef<Phase>('idle')
  const setStatus = (value: Phase) => {
    phaseRef.current = value
    setPhase(value)
  }

  useEffect(() => {
    if (phase === 'idle') return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    const timer = window.setInterval(() => {
      const current = run.current
      if (current) setElapsed((performance.now() - current.started) / 1000)
    }, 500)
    window.addEventListener('beforeunload', warn)
    return () => {
      clearInterval(timer)
      window.removeEventListener('beforeunload', warn)
    }
  }, [phase])

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (stranded.current?.jobs.length) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  function currentSession(item: Run) {
    return getSession(item.id) ?? item.session
  }

  function updateStats(item: Run) {
    item.stats.pending = item.queue.length
    item.stats.queuedSeconds = item.queue.seconds
    setDiagnostics({ ...item.stats })
  }

  function makeRun(
    session: Session,
    profile: Profile,
    release: () => void,
  ): Run {
    const options = { ...settings }
    const item: Run = {
      id: session.id,
      session,
      profile,
      options,
      release,
      chunker: new AudioChunker(options),
      writes: Promise.resolve(),
      unstored: [],
      stats: { ...emptyDiagnostics },
      canceled: false,
      closing: false,
      storageFailed: false,
      writesWaiting: 0,
      rawTail: '',
      started: performance.now(),
      get queue() {
        return queue
      },
    }
    const queue: InferenceQueue = new InferenceQueue(
      async (job) => {
        const pcm = await jobSamples(job.id)
        let recognition
        const fresh = job.seconds - job.overlap
        const original = session.retainAudio
          ? pcm.slice(Math.round(job.overlap * sampleRate))
          : undefined
        const [from, to] = job.voicedRange ?? [0, pcm.length]
        const inferenceJob = {
          ...job,
          start: job.start + from / sampleRate,
          overlap: Math.max(0, job.overlap - from / sampleRate),
          seconds: (to - from) / sampleRate,
        }
        const checkpointed = currentSession(item)
          .segments.at(-1)
          ?.id.startsWith(job.id + '-')
        if (job.speech && !checkpointed) {
          setPartial('')
          const language =
            session.detectedLanguage ??
            currentSession(item).detectedLanguage ??
            session.language
          const samples =
            from === 0 && to === pcm.length ? pcm : pcm.slice(from, to)
          recognition = await models.service.recognize(
            samples,
            language,
            session.task,
            setPartial,
          )
        }
        if (item.canceled) return
        const prior = currentSession(item)
        const segments = recognition
          ? appendRecognition(
              prior.segments,
              recognition,
              inferenceJob,
              prior.paragraphs,
              prior.paragraphSilence,
              item.rawTail,
            )
          : []
        const next = {
          ...prior,
          profile,
          updated: new Date().toISOString(),
          detectedLanguage:
            prior.language === 'auto'
              ? (recognition?.detectedLanguage ?? prior.detectedLanguage)
              : undefined,
          duration: Math.max(prior.duration, job.start + job.seconds),
          segments: segments.length
            ? [...prior.segments, ...segments]
            : prior.segments,
        }
        // Queue commit and user edits can both occur while a transaction is running. Publish
        // before awaiting, so subsequent edits always begin from the latest transcript.
        const committed = finishJob(
          job,
          options.autosave ? next : undefined,
          original,
        )
        item.session = next
        publish(next)
        await committed
        if (recognition)
          item.rawTail = (item.rawTail + ' ' + recognition.text).slice(-600)
        setPartial('')
        item.stats.processed += fresh
        if (recognition) {
          item.stats.speechSeconds += fresh
          item.stats.inference += recognition.inferenceSeconds
        }
      },
      () => updateStats(item),
      (error) => {
        setPartial('')
        const detail = error instanceof Error ? error.message : String(error)
        message(
          `Transcription stopped. ${detail} Captured audio remains available under Retry pending audio.`,
        )
        if (item.microphone && !item.closing) void stop()
      },
    )
    return item
  }

  async function store(item: Run, job: AudioJob) {
    await storeJob(job)
    const { pcm: _pcm, ...reference } = job
    item.queue.add(reference)
  }

  function submit(item: Run, chunk: Chunk) {
    const job: AudioJob = {
      id: crypto.randomUUID(),
      sessionId: item.id,
      start: chunk.start,
      overlap: chunk.overlap,
      seconds: chunk.pcm.length / sampleRate,
      speech: chunk.speech,
      pcm: chunk.pcm,
      voicedRange: chunk.voicedRange,
    }
    item.writesWaiting++
    item.writes = item.writes
      .then(async () => {
        if (item.storageFailed) {
          item.unstored.push(job)
          return
        }
        try {
          await store(item, job)
          if (
            item.microphone &&
            item.queue.seconds >= maxQueueSeconds &&
            !item.closing
          ) {
            message(
              'The local transcription queue reached 30 minutes. Recording stopped so the model can process the buffered audio.',
            )
            void stop()
          }
        } catch {
          item.storageFailed = true
          item.unstored.push(job)
          message(
            'Local storage could not save pending audio. Keep this tab open, free browser storage, then select Retry pending audio.',
          )
          if (item.microphone && !item.closing) void stop()
        }
      })
      .finally(() => {
        item.writesWaiting--
      })
    if (item.microphone && item.writesWaiting >= 6 && !item.closing) {
      message(
        'Local storage is responding slowly. Recording stopped to preserve the buffered audio.',
      )
      void stop()
    }
  }

  function receive(item: Run, pcm: Float32Array<ArrayBuffer>) {
    const chunk = item.chunker.push(pcm)
    if (chunk) submit(item, chunk)
    if (item.microphone) {
      waveform.current.copyWithin(0, 1)
      const input = rms(pcm)
      waveform.current[waveform.current.length - 1] = Math.min(
        1,
        Math.sqrt(input * 8),
      )
      setLevel(Math.min(1, input * 4))
      setDuration(item.chunker.duration)
    }
  }

  async function complete(item: Run, interrupted = false) {
    await item.writes
    await item.queue.idle()
    if (item.unstored.length)
      stranded.current = { id: item.id, jobs: item.unstored }
    const prior = currentSession(item)
    const final = {
      ...prior,
      updated: new Date().toISOString(),
      duration: Math.max(prior.duration, item.chunker.duration),
      state:
        interrupted || item.queue.failure || item.storageFailed || item.canceled
          ? ('unfinished' as const)
          : ('complete' as const),
    }
    try {
      await saveSession(final)
    } catch {
      message(
        'The final transcript could not be saved. Keep this tab open and export the text or free local storage and select Save.',
      )
    }
    const latest = currentSession(item)
    publish({
      ...final,
      title: latest.title,
      segments: latest.segments,
      tags: latest.tags,
    })
    setDuration(final.duration)
    setLevel(0)
    setPartial('')
    if (run.current === item) run.current = null
    item.release()
    intent.current = false
    setStatus('idle')
  }

  async function reserve(
    profile: Profile,
    languageTask = settings.task,
    forNewSession = false,
  ) {
    if (intent.current || phaseRef.current !== 'idle' || models.busy) return
    if (!supportsTask(profile.model, languageTask)) {
      message(
        'Large V3 Turbo transcribes speech only. Select another model to translate into English.',
      )
      return
    }
    intent.current = true
    setStatus('preparing')
    let release: (() => void) | null = null
    try {
      release = await originLock()
      if (!release) {
        message(
          'OpenVoicePad is already processing audio in another tab. Finish that session first.',
        )
        return
      }
      const prepared = await models.prepare(profile, true, forNewSession)
      if (prepared) return { release, profile: prepared }
    } catch (error) {
      message(
        error instanceof Error
          ? error.message
          : 'Could not start transcription. Reload and retry.',
      )
    } finally {
      // A successful reservation passes ownership to the session.
      if (!release) {
        intent.current = false
        setStatus('idle')
      }
    }
    release?.()
    intent.current = false
    setStatus('idle')
  }

  async function create(
    source: Session['source'],
    profile: Profile,
    release: () => void,
    title?: string,
  ) {
    const now = new Date().toISOString()
    const session: Session = {
      id: crypto.randomUUID(),
      title: title || 'Untitled recording',
      created: now,
      updated: now,
      duration: 0,
      language: settings.language,
      task: settings.task,
      profile,
      source,
      state: 'unfinished',
      segments: [],
      tags: [],
      retainAudio: settings.retainAudio,
      paragraphs: settings.paragraphs,
      paragraphSilence: settings.paragraphSilence,
    }
    await saveSession(session)
    const item = makeRun(session, profile, release)
    run.current = item
    publish(session, true)
    setDiagnostics({ ...emptyDiagnostics })
    setDuration(0)
    setElapsed(0)
    waveform.current.fill(0)
    return item
  }

  function resetStart(release: () => void) {
    release()
    run.current = null
    intent.current = false
    setStatus('idle')
  }

  async function start() {
    if (stranded.current?.jobs.length) {
      message(
        'Recover the audio still held in this tab before starting another recording.',
      )
      return
    }
    if (intent.current || phaseRef.current !== 'idle' || models.busy) return
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
      message(
        'Microphone capture requires HTTPS or localhost and a browser with AudioWorklet support.',
      )
      return
    }
    // Unlock the audio context in the record-button gesture, before model setup.
    let context: AudioContext
    try {
      context = new AudioContext({ latencyHint: 'interactive' })
      void context.resume().catch(() => undefined)
    } catch (error) {
      message(microphoneError(error))
      return
    }
    const reservation = await reserve(models.profile, settings.task, true)
    if (!reservation) {
      await context.close().catch(() => undefined)
      return
    }
    const { release, profile } = reservation
    let mic: Microphone | undefined
    try {
      mic = await openMicrophone(
        context,
        settings,
        (pcm) => {
          if (run.current) receive(run.current, pcm)
        },
        (detail) => {
          message(detail)
          if (detail.includes('suspended')) {
            if (phaseRef.current === 'recording') void pause()
          } else if (
            phaseRef.current === 'recording' ||
            phaseRef.current === 'paused'
          ) {
            void stop()
          }
        },
      )
      const item = await create('microphone', profile, release)
      item.microphone = mic
      await mic.start()
      setStatus('recording')
      refreshMics()
    } catch (error) {
      await mic?.close().catch(() => undefined)
      if (run.current) await complete(run.current, true)
      else resetStart(release)
      message(microphoneError(error))
    }
  }

  async function pause() {
    const item = run.current
    if (!item?.microphone || item.closing || phaseRef.current !== 'recording')
      return
    setStatus('paused')
    setLevel(0)
    item.pausing = item.microphone.pause().then(() => {
      const tail = item.chunker.flush()
      if (tail) submit(item, tail)
      setLevel(0)
    })
    await item.pausing
  }

  async function resume() {
    const item = run.current
    if (!item?.microphone || item.closing || phaseRef.current !== 'paused')
      return
    try {
      await item.pausing
      if (item.closing || phaseRef.current !== 'paused') return
      setStatus('recording')
      await item.microphone.start()
    } catch (error) {
      message(microphoneError(error))
      void stop()
    }
  }

  async function stop() {
    const item = run.current
    if (!item || item.closing || !item.microphone) return
    item.closing = true
    setStatus('finishing')
    await item.pausing
    await item.microphone
      .close()
      .catch(() =>
        message(
          'The audio device closed unexpectedly. Buffered audio will still be processed.',
        ),
      )
    const tail = item.chunker.flush()
    if (tail) submit(item, tail)
    setDuration(item.chunker.duration)
    await complete(item)
  }

  async function importFile(file: File) {
    if (stranded.current?.jobs.length) {
      message(
        'Recover the audio still held in this tab before importing another file.',
      )
      return
    }
    const reservation = await reserve(models.profile, settings.task, true)
    if (!reservation) return
    const { release, profile } = reservation
    let item: Run | undefined
    try {
      item = await create(
        'file',
        profile,
        release,
        file.name.replace(/\.[^.]+$/, ''),
      )
      setImportDuration(0)
      setStatus('importing')
      const audio = await openAudio(file)
      setImportDuration(audio.duration)
      for await (const pcm of audio.blocks) {
        if (item.canceled || item.queue.failure || item.storageFailed) break
        receive(item, pcm)
        if (item.chunker.duration - item.stats.processed > 30) {
          await item.writes
          await item.queue.idle()
        }
      }
      const tail = item.chunker.flush()
      if (tail) submit(item, tail)
      setStatus('finishing')
      await complete(
        item,
        item.canceled || item.chunker.duration + 0.1 < audio.duration,
      )
    } catch (error) {
      if (item) await complete(item, true)
      else resetStart(release)
      message(
        error instanceof Error
          ? error.message
          : 'Could not import the audio file.',
      )
    }
  }

  function cancelImport() {
    const item = run.current
    if (!item || item.microphone) return
    item.canceled = true
    item.queue.stop()
    models.unload()
    setPartial('')
    message(
      'Import canceled. The transcript so far and any queued audio are available in the library.',
    )
  }

  async function retry(session: Session, requested?: Profile) {
    const pending = await listJobs(session.id).catch(() => undefined)
    if (!pending) {
      message(
        'Could not read the audio queue. Check browser storage and retry.',
      )
      return
    }
    const memory =
      stranded.current?.id === session.id ? stranded.current.jobs : []
    if (!pending.length && !memory.length) {
      const resolved = {
        ...session,
        state: 'complete' as const,
        updated: new Date().toISOString(),
      }
      try {
        await saveSession(resolved)
        publish(resolved)
        message(
          'Recovered the saved transcript. No unprocessed audio was found.',
        )
      } catch {
        message(
          'Could not save the recovered transcript. Free local storage and retry.',
        )
      }
      return
    }
    const profile = requested ?? session.profile
    if (
      requested &&
      requested.model !== session.profile.model &&
      !window.confirm(
        'Process the remaining audio with a different model? The existing transcript will be kept.',
      )
    )
      return
    const reservation = await reserve(profile, session.task)
    if (!reservation) return
    const item = makeRun(session, reservation.profile, reservation.release)
    run.current = item
    publish(session, true)
    setDuration(session.duration)
    setImportDuration(0)
    setStatus('finishing')
    for (const job of pending) item.queue.add(job)
    for (const job of memory) {
      try {
        await store(item, job)
      } catch {
        item.storageFailed = true
        item.unstored.push(job)
      }
    }
    if (memory.length && stranded.current?.id === session.id)
      stranded.current = undefined
    await complete(item, item.storageFailed)
  }

  function discardUnstored(id?: string) {
    if (!id || stranded.current?.id === id) stranded.current = undefined
  }

  return {
    phase,
    duration,
    level,
    waveform,
    diagnostics,
    partial,
    elapsed,
    importDuration,
    start,
    pause,
    resume,
    stop,
    importFile,
    cancelImport,
    retry,
    discardUnstored,
    activeSession: run.current?.id,
    importActive: run.current?.session.source === 'file',
  }
}

export type Recording = ReturnType<typeof useRecording>
