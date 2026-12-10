import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clock, countWords } from '../src/utils/time'
import {
  appendRecognition,
  formatSentences,
  spokenText,
  trimOverlap,
} from '../src/utils/transcript'
import {
  exportName,
  generateExport,
  type ExportOptions,
} from '../src/services/exportService'
import type { ChunkRef, Segment, Session } from '../src/types'

const prior: Segment = {
  id: 's1',
  start: 5,
  end: 9.2,
  text: 'Check the café sign.',
  paragraph: true,
}
const job: ChunkRef = {
  id: 'j2',
  sessionId: 'session',
  start: 8,
  overlap: 2,
  seconds: 8,
  speech: true,
}
const session: Session = {
  id: 'session',
  title: 'Café Sign Check',
  language: 'en',
  created: '2026-12-09T12:00:00Z',
  updated: '2026-12-09T12:00:10Z',
  duration: 13,
  profile: { model: 'small', device: 'wasm', precision: 'q8' },
  source: 'microphone',
  task: 'transcribe',
  retainAudio: false,
  state: 'complete',
  paragraphs: true,
  paragraphSilence: 2,
  tags: ['Meeting'],
  segments: [
    prior,
    {
      id: 's2',
      start: 10.25,
      end: 13,
      text: 'The lights are ready.',
      paragraph: true,
    },
  ],
}
const plain: ExportOptions = {
  format: 'txt',
  title: false,
  metadata: false,
  timestamps: false,
  paragraphs: true,
}

test('overlap deduplication is Unicode-aware and preserves new text', () => {
  assert.equal(
    trimOverlap('Check the café sign.', 'CAFÉ SIGN. Open the side door.'),
    'Open the side door.',
  )
  assert.equal(
    trimOverlap('The front desk is clear.', 'Move the crates outside.'),
    'Move the crates outside.',
  )
})

test('segments stay chronological and chunk timestamps use the session clock', () => {
  const next = appendRecognition(
    [prior],
    {
      text: '',
      inferenceSeconds: 1,
      chunks: [
        { text: 'Check the café sign.', timestamp: [0, 1.1] },
        { text: 'Café sign. Open the side door.', timestamp: [1, 3.5] },
        { text: 'Return after lunch.', timestamp: [6, null] },
      ],
    },
    job,
    true,
    2,
  )
  assert.deepEqual(
    next.map(({ text, start, end, paragraph }) => ({
      text,
      start,
      end,
      paragraph,
    })),
    [
      { text: 'Open the side door.', start: 9.2, end: 11.5, paragraph: false },
      { text: 'Return after lunch.', start: 14, end: 16, paragraph: true },
    ],
  )
})

test('timestamps preserve milliseconds and support sessions beyond one hour', () => {
  assert.equal(clock(3670.125, 'srt'), '01:01:10,125')
  assert.equal(clock(3670.125, 'vtt'), '01:01:10.125')
  assert.equal(clock(-1), '00:00:00')
  assert.equal(countWords('Two café doors opened.'), 4)
})

test('plain text exports the spoken words, preserves Unicode and supports selections', () => {
  assert.equal(
    generateExport(session, plain),
    'Check the café sign.\n\nThe lights are ready.\n',
  )
  assert.equal(
    generateExport(session, { ...plain, selected: 'lights' }),
    'lights\n',
  )
  assert.equal(
    spokenText(session.segments, false),
    'Check the café sign. The lights are ready.',
  )
  assert.equal(exportName(session, 'txt'), '2026-12-09-café-sign-check.txt')
})

test('exports formatted Markdown, selected metadata and subtitle timecodes', () => {
  const options = { ...plain, title: true, metadata: true, timestamps: true }
  assert.match(
    generateExport(session, { ...options, format: 'md' }),
    /^# Café Sign Check\n\nDate: 2026-12-09[\s\S]+\[00:00:10\]/,
  )
  const json = JSON.parse(
    generateExport(session, { ...options, format: 'json' }),
  )
  assert.equal(json.metadata.language, 'English')
  assert.equal(json.segments.length, 2)
  assert.match(
    generateExport(session, { ...options, format: 'srt' }),
    /00:00:10,250 --> 00:00:13,000/,
  )
  assert.match(
    generateExport(session, { ...options, format: 'vtt' }),
    /^WEBVTT[\s\S]+00:00:10\.250 --> 00:00:13\.000/,
  )
})

test('formatting merges fragments across lines and preserves sentence boundaries', () => {
  const sources: Segment[] = [
    { id: 'a', start: 0, end: 3, text: 'today we hung', paragraph: true },
    {
      id: 'b',
      start: 3,
      end: 6,
      text: 'the paper lanterns,   ',
      paragraph: false,
    },
    {
      id: 'c',
      start: 6,
      end: 9,
      text: 'and tested the lights. next time\nwe will paint the signs',
      paragraph: false,
    },
    { id: 'd', start: 9, end: 11, text: 'together, ', paragraph: true },
  ]
  const formatted = formatSentences(sources)
  assert.deepEqual(
    formatted.map((segment) => segment.text),
    [
      'Today we hung the paper lanterns, and tested the lights.',
      'Next time we will paint the signs together.',
    ],
  )
  assert.equal(formatted[0].start, 0)
  assert.equal(formatted[1].end, 11)
  assert.ok(formatted[0].end <= formatted[1].start)
  assert.equal(
    spokenText(formatted),
    formatted.map((segment) => segment.text).join('\n'),
  )
  assert.equal(
    generateExport({ ...session, segments: formatted }, plain),
    spokenText(formatted) + '\n',
  )
  assert.deepEqual(formatSentences(formatted), formatted)
})

test('formatting retains questions, punctuation across segment edges, and decimal numbers', () => {
  const formatted = formatSentences([
    { id: 'a', start: 0, end: 1, text: 'Was it 3.5', paragraph: true },
    {
      id: 'b',
      start: 1,
      end: 4,
      text: '? Yes.  Watch the step!\nclose the gate',
      paragraph: true,
    },
  ])
  assert.deepEqual(
    formatted.map((segment) => segment.text),
    ['Was it 3.5?', 'Yes.', 'Watch the step!', 'Close the gate.'],
  )
})

test('formatting capitalizes the first letter after an opening quote using the transcript locale', () => {
  const formatted = formatSentences(
    [
      {
        ...prior,
        text: '“éclair trays are ready.” please bring the café sign.',
      },
    ],
    'en',
  )
  assert.deepEqual(
    formatted.map((segment) => segment.text),
    ['“Éclair trays are ready.”', 'Please bring the café sign.'],
  )
})
