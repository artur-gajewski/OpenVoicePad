import { X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppHeader } from './components/layout/AppHeader'
import { IconButton } from './components/layout/Controls'
import type { Page } from './components/layout/navigation'
import { Sidebar } from './components/layout/Sidebar'
import { LibraryView } from './components/library/LibraryView'
import { ModelsView } from './components/models/ModelsView'
import { ModelPreparation } from './components/models/ModelPreparation'
import {
  DeleteRecordingDialog,
  DiagnosticsDialog,
  RecordingDetailsDialog,
  RecoverRecordingDialog,
} from './components/recording/RecordingDialogs'
import { SettingsView } from './components/settings/SettingsView'
import { ExportDialog } from './components/transcription/ExportDialog'
import { SummaryDialog } from './components/transcription/SummaryDialog'
import { useMicrophone } from './hooks/useMicrophone'
import { useModelManager } from './hooks/useModelManager'
import { useRecording } from './hooks/useRecording'
import { AboutView } from './pages/AboutView'
import { ImportView } from './pages/ImportView'
import { RecordingView } from './pages/RecordingView'
import { download, exportName } from './services/exportService'
import { deleteModelAssets } from './services/modelAssetStorage'
import { chooseProfile, profileKey } from './services/modelService'
import {
  clearDatabase,
  deleteSession,
  listSessions,
  saveSession,
  sessionAudio,
} from './services/storageService'
import {
  clearSettings,
  defaults,
  persistSettings,
  readSettings,
} from './stores/settings'
import type { Profile, Session, Settings } from './types'
import { languageName } from './utils/languages'
import { formatSentences, spokenText } from './utils/transcript'

type Dialog = 'diagnostics' | 'details' | 'recover' | 'summary'

export default function App() {
  const [page, setPage] = useState<Page>('record')
  const [drawer, setDrawer] = useState(false)
  const [settings, setSettings] = useState(readSettings)
  const [sessions, setSessions] = useState<Session[]>([])
  const sessionsRef = useRef(new Map<string, Session>())
  const [selectedId, setSelectedId] = useState<string>()
  const [notice, setNotice] = useState('')
  const [toast, setToast] = useState('')
  const [saved, setSaved] = useState('Stored locally')
  const [dialog, setDialog] = useState<Dialog>()
  const [deleteTarget, setDeleteTarget] = useState<Session>()
  const [exporting, setExporting] = useState<{
    sessions: Session[]
    selection?: string
  }>()
  const microphones = useMicrophone()

  const notify = useCallback((message: string) => setNotice(message), [])
  const manager = useModelManager(settings, notify)
  const getSession = useCallback(
    (id: string) => sessionsRef.current.get(id),
    [],
  )
  const publish = useCallback((session: Session, focus = false) => {
    sessionsRef.current.set(session.id, session)
    setSessions(
      [...sessionsRef.current.values()].sort((a, b) =>
        b.created.localeCompare(a.created),
      ),
    )
    if (focus) setSelectedId(session.id)
  }, [])

  const recording = useRecording(
    settings,
    manager,
    getSession,
    publish,
    notify,
    microphones.refresh,
  )
  const locked = recording.phase !== 'idle'
  const session = selectedId ? getSession(selectedId) : undefined
  const factor = recording.diagnostics.speechSeconds
    ? recording.diagnostics.inference / recording.diagnostics.speechSeconds
    : 0
  const usableModel =
    recording.activeSession && session ? session.profile : manager.profile
  const downloaded = manager.isCached(usableModel)
  const isLoaded = Boolean(
    manager.loaded && profileKey(manager.loaded) === profileKey(usableModel),
  )

  useEffect(() => {
    let current = true
    void listSessions()
      .then((items) => {
        if (!current) return
        const sorted = items.sort((a, b) => b.created.localeCompare(a.created))
        for (const item of sorted)
          if (!sessionsRef.current.has(item.id))
            sessionsRef.current.set(item.id, item)
        setSessions(
          [...sessionsRef.current.values()].sort((a, b) =>
            b.created.localeCompare(a.created),
          ),
        )
        const interrupted = sorted.find((item) => item.state === 'unfinished')
        if (interrupted) setSelectedId((id) => id ?? interrupted.id)
      })
      .catch(() =>
        notify(
          'Local storage could not be opened. Check your browser’s site storage settings and reload.',
        ),
      )
    return () => {
      current = false
    }
  }, [notify])

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme
    document.documentElement.dataset.density = settings.density
    document
      .querySelector('meta[name=theme-color]')
      ?.setAttribute(
        'content',
        settings.theme === 'light' ||
          (settings.theme === 'system' &&
            matchMedia('(prefers-color-scheme: light)').matches)
          ? '#f5f2ee'
          : '#191817',
      )
  }, [settings.theme, settings.density])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 3500)
    return () => clearTimeout(timer)
  }, [toast])

  const navigate = useCallback((next: Page) => {
    setPage(next)
    setDrawer(false)
  }, [])
  const openSession = useCallback(
    (id: string) => {
      setSelectedId(id)
      setSaved('Saved locally')
      navigate('record')
    },
    [navigate],
  )
  const newSession = () => {
    if (!locked) {
      setSelectedId(undefined)
      setNotice('')
      navigate('record')
    }
  }

  function update(partial: Partial<Settings>) {
    const next = { ...settings, ...partial }
    if (next.model === 'turbo' && next.task === 'translate')
      next.task = 'transcribe'
    if (
      next.language === 'yue' &&
      !['large', 'turbo'].includes(chooseProfile(next, manager.hardware).model)
    )
      next.language = 'auto'
    setSettings(next)
    try {
      persistSettings(next)
    } catch {
      notify(
        'Could not save your settings. Check the browser’s local storage permissions.',
      )
    }
  }

  const writeSession = useCallback(
    async (next: Session, force = false) => {
      if (!force && !settings.autosave) {
        setSaved('Unsaved edits')
        return
      }
      try {
        await saveSession(next)
        setSaved('Saved locally')
        if (force) setToast('Transcription saved')
      } catch {
        setSaved('Save failed')
        notify(
          'Could not save the transcript. Free local storage and select Save, or export the text.',
        )
      }
    },
    [settings.autosave, notify],
  )

  function changeSession(diff: Partial<Session>) {
    if (!selectedId) return
    const current = getSession(selectedId)
    if (!current) return
    const next = { ...current, ...diff, updated: new Date().toISOString() }
    publish(next)
    void writeSession(next)
  }

  const edit = useCallback(
    (id: string, text: string) => {
      const current = selectedId ? getSession(selectedId) : undefined
      if (!current) return
      const next = {
        ...current,
        updated: new Date().toISOString(),
        segments: current.segments.map((item) =>
          item.id === id ? { ...item, text } : item,
        ),
      }
      publish(next)
      void writeSession(next)
    },
    [selectedId, getSession, publish, writeSession],
  )

  async function duplicate(original: Session) {
    const date = new Date().toISOString()
    const copy: Session = {
      ...original,
      id: crypto.randomUUID(),
      title: `${original.title} (copy)`,
      created: date,
      updated: date,
      state: 'complete',
      retainAudio: false,
    }
    try {
      await saveSession(copy)
      publish(copy)
      setToast('Transcription duplicated')
    } catch {
      notify(
        'Could not duplicate the transcript. Check browser storage and retry.',
      )
    }
  }

  async function remove(item: Session) {
    try {
      await deleteSession(item.id)
      recording.discardUnstored(item.id)
      sessionsRef.current.delete(item.id)
      setSessions(
        [...sessionsRef.current.values()].sort((a, b) =>
          b.created.localeCompare(a.created),
        ),
      )
      setSelectedId((previous) => (previous === item.id ? undefined : previous))
      setToast('Recording deleted')
    } catch {
      notify(
        'Could not delete the recording. Close other OpenVoicePad tabs and retry.',
      )
    }
  }

  async function clear() {
    if (
      !window.confirm(
        'Delete all local recordings, audio, settings and downloaded models? This cannot be undone.',
      )
    )
      return
    try {
      manager.unload()
      await clearDatabase()
      recording.discardUnstored()
      await deleteModelAssets()
      clearSettings()
      manager.resetAutomaticModel()
      sessionsRef.current.clear()
      setSessions([])
      setSelectedId(undefined)
      setSettings(defaults)
      await manager.refresh()
      setToast('Local data deleted')
    } catch {
      notify(
        'Some local data could not be deleted. Close other OpenVoicePad tabs and retry.',
      )
    }
  }

  async function copy() {
    if (!session) return
    try {
      await navigator.clipboard.writeText(spokenText(session.segments))
      setToast('Transcription copied')
    } catch {
      notify(
        'Clipboard access was denied. Select and copy the text manually, or export it.',
      )
    }
  }

  async function audioFile() {
    if (!session) return
    try {
      const file = await sessionAudio(session.id)
      await download(file, exportName(session, 'wav'), false)
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : 'Could not download the saved audio.',
      )
    }
  }

  async function prepareFallback(profile: Profile) {
    if (await manager.prepare(profile))
      update({
        model: profile.model,
        device: profile.device,
        precision: profile.precision,
      })
  }

  function formatSession() {
    if (locked || session?.state !== 'complete') return
    const language =
      session.task === 'translate'
        ? 'en'
        : (session.detectedLanguage ?? session.language)
    changeSession({
      segments: formatSentences(
        session.segments,
        language === 'auto' ? undefined : language,
      ),
    })
  }

  return (
    <div className="app-shell">
      <Sidebar
        page={page}
        navigate={navigate}
        sessions={sessions}
        open={drawer}
        close={() => setDrawer(false)}
        current={selectedId}
        select={openSession}
        remove={setDeleteTarget}
        newSession={newSession}
        busy={locked}
        offline={manager.offline && downloaded}
      />
      <main className="main-panel">
        <AppHeader
          page={page}
          device={usableModel.device}
          engineActive={isLoaded}
          navigate={navigate}
          openNavigation={() => setDrawer(true)}
          returnToRecording={
            locked &&
            page !== 'record' &&
            recording.phase !== 'importing' &&
            !recording.importActive
          }
        />

        <div className={`content ${page === 'record' ? 'record-content' : ''}`}>
          {notice && (
            <div role="alert" className="notice error-notice">
              <span>{notice}</span>
              <IconButton label="Dismiss message" onClick={() => setNotice('')}>
                <X size={16} />
              </IconButton>
            </div>
          )}
          {page !== 'models' && (
            <ModelPreparation
              manager={manager}
              locked={locked}
              compact
              useFallback={(profile) => {
                setNotice('')
                void prepareFallback(profile)
              }}
            />
          )}
          {page === 'record' && (
            <RecordingView
              session={session}
              recording={recording}
              settings={settings}
              devices={microphones.devices}
              model={usableModel.model}
              modelReady={!manager.detecting}
              modelBusy={Boolean(manager.busy)}
              saved={saved}
              update={update}
              rename={(title) => changeSession({ title })}
              edit={edit}
              format={formatSession}
              summarize={
                !manager.detecting && !manager.hardware.mobile && !manager.busy
                  ? () => setDialog('summary')
                  : undefined
              }
              copy={() => void copy()}
              save={() => {
                if (session) void writeSession(session, true)
              }}
              openExport={(selection) => {
                if (session) setExporting({ sessions: [session], selection })
              }}
              openImport={() => navigate('import')}
              retry={() => setDialog('recover')}
              showDetails={() => setDialog('details')}
              showDiagnostics={() => setDialog('diagnostics')}
              newSession={newSession}
            />
          )}
          {page === 'library' && (
            <LibraryView
              sessions={sessions}
              open={openSession}
              duplicate={(item) => void duplicate(item)}
              remove={setDeleteTarget}
              exportItems={(items) => setExporting({ sessions: items })}
              locked={locked}
            />
          )}
          {page === 'import' && (
            <ImportView
              recording={recording}
              locked={locked || Boolean(manager.busy)}
              detail={manager.loading}
              session={session?.source === 'file' ? session : undefined}
              open={openSession}
            />
          )}
          {page === 'models' && (
            <ModelsView
              manager={manager}
              settings={settings}
              update={update}
              locked={locked}
              factor={factor}
              useFallback={(profile) => void prepareFallback(profile)}
            />
          )}
          {page === 'settings' && (
            <SettingsView
              settings={settings}
              update={update}
              devices={microphones.devices}
              manager={manager}
              locked={locked || Boolean(manager.busy)}
              clear={() => void clear()}
            />
          )}
          {page === 'about' && <AboutView />}
        </div>
        <footer className="statusbar">
          <span>
            <i className={downloaded ? 'status-good' : ''} />
            {manager.detecting
              ? 'Checking hardware'
              : downloaded
                ? 'Model downloaded'
                : 'Model downloads on first use'}
          </span>
          <span>
            {manager.offline && downloaded
              ? 'Offline available'
              : 'Audio and transcripts stay on this device'}
          </span>
        </footer>
      </main>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
      {deleteTarget && (
        <DeleteRecordingDialog
          session={deleteTarget}
          close={() => setDeleteTarget(undefined)}
          confirm={() => {
            setDeleteTarget(undefined)
            void remove(deleteTarget)
          }}
        />
      )}
      {exporting && (
        <ExportDialog
          sessions={exporting.sessions}
          selected={exporting.selection}
          settings={settings}
          close={() => setExporting(undefined)}
          notify={(message) =>
            message.startsWith('Could not')
              ? notify(message)
              : setToast(message)
          }
        />
      )}
      {dialog === 'diagnostics' && (
        <DiagnosticsDialog
          profile={manager.loaded}
          diagnostics={recording.diagnostics}
          factor={factor}
          close={() => setDialog(undefined)}
          openModels={() => {
            setDialog(undefined)
            navigate('models')
          }}
        />
      )}
      {dialog === 'summary' && session && (
        <SummaryDialog
          lastUsed={settings.lastSummary}
          remember={(lastSummary) => update({ lastSummary })}
          request={{
            text: spokenText(session.segments),
            language:
              session.task === 'translate'
                ? 'English'
                : session.language === 'auto' && !session.detectedLanguage
                  ? undefined
                  : languageName(session.detectedLanguage ?? session.language),
          }}
          releaseWhisper={manager.unload}
          close={() => setDialog(undefined)}
        />
      )}
      {dialog === 'details' && session && (
        <RecordingDetailsDialog
          session={session}
          locked={locked}
          close={() => setDialog(undefined)}
          downloadAudio={() => void audioFile()}
          saveTags={(tags) => {
            changeSession({ tags })
            setDialog(undefined)
          }}
        />
      )}
      {dialog === 'recover' && session && (
        <RecoverRecordingDialog
          original={session.profile}
          current={manager.profile}
          close={() => setDialog(undefined)}
          retry={(profile) => {
            setDialog(undefined)
            void recording.retry(session, profile)
          }}
        />
      )}
    </div>
  )
}
