import type { ExportFormat, Session } from '../types'
import { clock, countWords } from '../utils/time'
import { languageName } from '../utils/languages'
import { getModel } from './modelService'
import { spokenText } from '../utils/transcript'

export interface ExportOptions {
  format: ExportFormat
  title: boolean
  metadata: boolean
  timestamps: boolean
  paragraphs: boolean
  selected?: string
}

export const formats: { id: ExportFormat; label: string; mime: string }[] = [
  { id: 'txt', label: 'Plain text (.txt)', mime: 'text/plain' },
  { id: 'md', label: 'Markdown (.md)', mime: 'text/markdown' },
  { id: 'json', label: 'JSON (.json)', mime: 'application/json' },
  { id: 'srt', label: 'SubRip (.srt)', mime: 'application/x-subrip' },
  { id: 'vtt', label: 'WebVTT (.vtt)', mime: 'text/vtt' },
]

export function exportName(session: Session, extension: string) {
  const slug = session.title
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 100)
  return `${session.created.slice(0, 10)}-${slug || 'transcription'}.${extension}`
}

export function generateExport(session: Session, options: ExportOptions) {
  const { format, title, metadata, timestamps, paragraphs, selected } = options
  const segments = session.segments.filter((segment) => segment.text.trim())
  const text = selected ?? spokenText(segments, paragraphs)
  const details = {
    date: session.created.slice(0, 10),
    duration: clock(session.duration),
    language: languageName(session.detectedLanguage ?? session.language),
    model: getModel(session.profile.model).name,
    task: session.task,
    words: countWords(text),
    tags: session.tags,
  }

  if (format === 'json') {
    return (
      JSON.stringify(
        {
          ...(title ? { title: session.title } : {}),
          ...(metadata
            ? {
                metadata: {
                  id: session.id,
                  created: session.created,
                  updated: session.updated,
                  ...details,
                },
              }
            : {}),
          text,
          ...(timestamps && selected === undefined ? { segments } : {}),
        },
        null,
        2,
      ) + '\n'
    )
  }

  if (format === 'srt' || format === 'vtt') {
    const vtt = format === 'vtt'
    const note = vtt
      ? [
          ...(title ? [session.title.replace(/[\r\n]/g, ' ')] : []),
          ...(metadata
            ? [
                `Date: ${details.date}`,
                `Duration: ${details.duration}`,
                `Language: ${details.language}`,
              ]
            : []),
        ]
      : []
    const cues = segments.map((segment, i) => {
      const cue = segment.text.trim().replace(/\n\s*\n/g, '\n')
      const safe = vtt
        ? cue.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        : cue
      return `${i + 1}\n${clock(segment.start, format)} --> ${clock(Math.max(segment.start + 0.001, segment.end), format)}\n${safe}`
    })
    return (
      (vtt
        ? 'WEBVTT\n\n' + (note.length ? `NOTE\n${note.join('\n')}\n\n` : '')
        : '') +
      cues.join('\n\n') +
      '\n'
    )
  }

  const body =
    timestamps && selected === undefined
      ? segments
          .map((segment) => `[${clock(segment.start)}]\n${segment.text.trim()}`)
          .join(paragraphs ? '\n\n' : '\n')
      : text
  const header = title ? (format === 'md' ? '# ' : '') + session.title : ''
  const description = metadata
    ? [
        `Date: ${details.date}`,
        `Duration: ${details.duration}`,
        `Language: ${details.language}`,
        `Model: ${details.model}`,
        ...(session.tags.length ? [`Tags: ${session.tags.join(', ')}`] : []),
      ].join('\n')
    : ''
  return [header, description, body].filter(Boolean).join('\n\n') + '\n'
}

type SavePicker = (options: object) => Promise<FileSystemFileHandle>

export async function download(blob: Blob, name: string, picker = true) {
  const save = (window as Window & { showSaveFilePicker?: SavePicker })
    .showSaveFilePicker
  if (picker && save) {
    try {
      const file = await save({ suggestedName: name })
      const writer = await file.createWritable()
      await writer.write(blob)
      await writer.close()
      return true
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError')
        return false
      if (!(error instanceof DOMException) || error.name !== 'SecurityError')
        throw error
    }
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  return true
}

export async function exportSession(
  session: Session,
  options: ExportOptions,
  picker = true,
) {
  const mime = formats.find((format) => format.id === options.format)!.mime
  const blob = new Blob([generateExport(session, options)], {
    type: `${mime};charset=utf-8`,
  })
  return download(blob, exportName(session, options.format), picker)
}
