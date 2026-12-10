import { AudioLines, Plus, ShieldCheck, X } from 'lucide-react'
import type { Session } from '../../types'
import { shortDate } from '../../utils/time'
import { IconButton } from './Controls'
import { navigation, type Page } from './navigation'

const pages = Object.keys(navigation) as Page[]

export function Sidebar({
  page,
  navigate,
  sessions,
  open,
  current,
  select,
  remove,
  close,
  newSession,
  busy,
  offline,
}: {
  page: Page
  navigate: (page: Page) => void
  sessions: Session[]
  open: boolean
  current?: string
  select: (id: string) => void
  remove: (session: Session) => void
  close: () => void
  newSession: () => void
  busy: boolean
  offline: boolean
}) {
  return (
    <>
      {open && (
        <button
          className="drawer-backdrop"
          onClick={close}
          aria-label="Close navigation"
        />
      )}
      <aside className={`sidebar ${open ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <span className="brand-mark">
            <AudioLines size={23} strokeWidth={2.2} />
          </span>
          <span>OpenVoicePad</span>
          <IconButton
            className="drawer-close"
            label="Close navigation"
            onClick={close}
          >
            <X size={19} />
          </IconButton>
        </div>
        <nav className="primary-nav" aria-label="Main navigation">
          {pages.map((id) => {
            const { label, icon: Icon } = navigation[id]
            return (
              <button
                key={id}
                onClick={() => navigate(id)}
                aria-current={page === id ? 'page' : undefined}
              >
                <Icon size={18} strokeWidth={1.75} />
                <span>{label}</span>
              </button>
            )
          })}
        </nav>
        <div className="recents">
          <div className="recents-heading">
            <h2>Recent recordings</h2>
            <IconButton
              label="New recording"
              onClick={newSession}
              disabled={busy}
            >
              <Plus size={16} />
            </IconButton>
          </div>
          {sessions.length ? (
            sessions.slice(0, 6).map((item) => {
              const title = item.title || 'Untitled recording'
              return (
                <div
                  key={item.id}
                  className={`recent-item ${current === item.id && page === 'record' ? 'current' : ''}`}
                >
                  <button
                    type="button"
                    className="recent-row"
                    disabled={busy && current !== item.id}
                    onClick={() => select(item.id)}
                  >
                    <AudioLines size={16} />
                    <span>
                      <strong>{title}</strong>
                      <small>
                        {shortDate(item.created)}{' '}
                        <span aria-hidden="true">·</span>{' '}
                        {item.state === 'unfinished'
                          ? 'Unfinished'
                          : `${Math.ceil(item.duration / 60)} min`}
                      </small>
                    </span>
                  </button>
                  <IconButton
                    className="recent-delete danger-icon"
                    label={`Delete ${title}`}
                    disabled={busy}
                    onClick={() => remove(item)}
                  >
                    <X size={16} />
                  </IconButton>
                </div>
              )
            })
          ) : (
            <p className="recent-empty">Saved recordings will appear here.</p>
          )}
        </div>
        <div className="sidebar-bottom">
          <ShieldCheck size={18} strokeWidth={1.8} />
          <div>
            <strong>Local processing</strong>
            <small>
              {offline ? 'Offline available' : 'Audio stays on this device'}
            </small>
          </div>
        </div>
      </aside>
    </>
  )
}
