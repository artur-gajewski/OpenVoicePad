import { Copy, Download, FolderOpen, Search, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { getModel } from '../../services/modelService'
import type { Session } from '../../types'
import { languageName } from '../../utils/languages'
import { clock, countWords, shortDate } from '../../utils/time'
import { spokenText } from '../../utils/transcript'
import { IconButton, Select } from '../layout/Controls'
import { ViewHeading } from '../layout/ViewHeading'

type Sort = 'recent' | 'oldest' | 'title' | 'duration'

export function LibraryView({
  sessions,
  open,
  duplicate,
  remove,
  exportItems,
  locked,
}: {
  sessions: Session[]
  open: (id: string) => void
  duplicate: (session: Session) => void
  remove: (session: Session) => void
  exportItems: (sessions: Session[]) => void
  locked: boolean
}) {
  const [query, setQuery] = useState('')
  const [tag, setTag] = useState('')
  const [sort, setSort] = useState<Sort>('recent')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const tags = useMemo(
    () => [...new Set(sessions.flatMap((session) => session.tags))].sort(),
    [sessions],
  )
  const items = useMemo(() => {
    const term = query.trim().toLocaleLowerCase()
    return sessions
      .filter(
        (session) =>
          (!tag || session.tags.includes(tag)) &&
          (!term ||
            `${session.title} ${spokenText(session.segments)}`
              .toLocaleLowerCase()
              .includes(term)),
      )
      .sort((a, b) =>
        sort === 'title'
          ? a.title.localeCompare(b.title)
          : sort === 'duration'
            ? b.duration - a.duration
            : sort === 'oldest'
              ? a.created.localeCompare(b.created)
              : b.created.localeCompare(a.created),
      )
  }, [sessions, query, tag, sort])
  const selectedItems = items.filter((item) => selected.has(item.id))
  const allSelected = Boolean(
    items.length && selectedItems.length === items.length,
  )

  function toggle(id: string) {
    setSelected((current) => {
      const updated = new Set(current)
      if (updated.has(id)) updated.delete(id)
      else updated.add(id)
      return updated
    })
  }

  return (
    <section className="view-stack">
      <ViewHeading
        title="Library"
        description={`${sessions.length} ${sessions.length === 1 ? 'recording' : 'recordings'} saved on this device`}
        actions={
          <button
            className="button"
            disabled={!selectedItems.length}
            onClick={() => exportItems(selectedItems)}
          >
            <Download size={16} /> Export selected
          </button>
        }
      />
      <div className="filter-bar">
        <label className="search-field">
          <Search size={17} />
          <input
            type="search"
            placeholder="Search recordings"
            aria-label="Search recordings"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <Select
          aria-label="Filter by tag"
          value={tag}
          onChange={(event) => setTag(event.target.value)}
        >
          <option value="">All tags</option>
          {tags.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </Select>
        <Select
          aria-label="Sort recordings"
          value={sort}
          onChange={(event) => setSort(event.target.value as Sort)}
        >
          <option value="recent">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="title">Title</option>
          <option value="duration">Duration</option>
        </Select>
      </div>
      <div className="table-box">
        {items.length > 0 ? (
          <table className="data-table library-table">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    checked={allSelected}
                    aria-label="Select all shown recordings"
                    onChange={() =>
                      setSelected((current) => {
                        const next = new Set(current)
                        for (const item of items) {
                          if (allSelected) next.delete(item.id)
                          else next.add(item.id)
                        }
                        return next
                      })
                    }
                  />
                </th>
                <th>Recording</th>
                <th>Date</th>
                <th>Duration</th>
                <th>Language</th>
                <th aria-label="Recording actions" />
              </tr>
            </thead>
            <tbody>
              {items.map((session) => (
                <tr key={session.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selected.has(session.id)}
                      onChange={() => toggle(session.id)}
                      aria-label={`Select ${session.title}`}
                    />
                  </td>
                  <td>
                    <button
                      className="text-button"
                      disabled={locked}
                      onClick={() => open(session.id)}
                    >
                      {session.title || 'Untitled recording'}
                    </button>
                    <small>
                      {getModel(session.profile.model).name} ·{' '}
                      {countWords(spokenText(session.segments))} words
                      {session.state === 'unfinished' ? ' · Unfinished' : ''}
                    </small>
                    {session.tags.length > 0 && (
                      <span className="tag-row">
                        {session.tags.map((value) => (
                          <span className="tag" key={value}>
                            {value}
                          </span>
                        ))}
                      </span>
                    )}
                  </td>
                  <td>{shortDate(session.created)}</td>
                  <td className="tabular-nums">{clock(session.duration)}</td>
                  <td>
                    {languageName(session.detectedLanguage ?? session.language)}
                  </td>
                  <td>
                    <div className="table-actions">
                      <IconButton
                        label={`Duplicate ${session.title}`}
                        disabled={locked}
                        onClick={() => duplicate(session)}
                      >
                        <Copy size={16} />
                      </IconButton>
                      <IconButton
                        label={`Export ${session.title}`}
                        onClick={() => exportItems([session])}
                      >
                        <Download size={16} />
                      </IconButton>
                      <IconButton
                        label={`Delete ${session.title}`}
                        className="danger-icon"
                        disabled={locked}
                        onClick={() => remove(session)}
                      >
                        <Trash2 size={16} />
                      </IconButton>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="empty-table">
            <FolderOpen size={29} strokeWidth={1.5} />
            <strong>
              {sessions.length
                ? 'No matching recordings'
                : 'No recordings saved'}
            </strong>
            <p>
              {sessions.length
                ? 'Try another search or tag.'
                : 'Record or import audio to add a transcription.'}
            </p>
          </div>
        )}
      </div>
      {locked && (
        <p className="muted text-sm">
          Finish the current session to open or modify recordings.
        </p>
      )}
    </section>
  )
}
