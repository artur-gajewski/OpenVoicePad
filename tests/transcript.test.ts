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
  text: 'Tämä on tärkeä asia.',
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
  title: 'Żółć ja ääni',
  language: 'fi',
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
      text: 'Dziękuję za rozmowę.',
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
    trimOverlap('Tämä on tärkeä asia.', 'TÄRKEÄ asia. Seuraava kohta.'),
    'Seuraava kohta.',
  )
  assert.equal(
    trimOverlap('Dziękuję bardzo.', 'Następny temat.'),
    'Następny temat.',
  )
})

test('segments stay chronological and chunk timestamps use the session clock', () => {
  const next = appendRecognition(
    [prior],
    {
      text: '',
      inferenceSeconds: 1,
      chunks: [
        { text: 'Tämä on tärkeä asia.', timestamp: [0, 1.1] },
        { text: 'Tärkeä asia. Seuraava kohta.', timestamp: [1, 3.5] },
        { text: 'Tauon jälkeen.', timestamp: [6, null] },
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
      { text: 'Seuraava kohta.', start: 9.2, end: 11.5, paragraph: false },
      { text: 'Tauon jälkeen.', start: 14, end: 16, paragraph: true },
    ],
  )
})

test('timestamps preserve milliseconds and support sessions beyond one hour', () => {
  assert.equal(clock(3670.125, 'srt'), '01:01:10,125')
  assert.equal(clock(3670.125, 'vtt'), '01:01:10.125')
  assert.equal(clock(-1), '00:00:00')
  assert.equal(countWords('Tämä on ääni. Dziękuję!'), 4)
})

test('plain text exports the spoken words, preserves Unicode and supports selections', () => {
  assert.equal(
    generateExport(session, plain),
    'Tämä on tärkeä asia.\n\nDziękuję za rozmowę.\n',
  )
  assert.equal(
    generateExport(session, { ...plain, selected: 'Dziękuję' }),
    'Dziękuję\n',
  )
  assert.equal(
    spokenText(session.segments, false),
    'Tämä on tärkeä asia. Dziękuję za rozmowę.',
  )
  assert.equal(exportName(session, 'txt'), '2026-12-09-żółć-ja-ääni.txt')
})

test('exports formatted Markdown, selected metadata and subtitle timecodes', () => {
  const options = { ...plain, title: true, metadata: true, timestamps: true }
  assert.match(
    generateExport(session, { ...options, format: 'md' }),
    /^# Żółć ja ääni\n\nDate: 2026-12-09[\s\S]+\[00:00:10\]/,
  )
  const json = JSON.parse(
    generateExport(session, { ...options, format: 'json' }),
  )
  assert.equal(json.metadata.language, 'Finnish')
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
    { id: 'a', start: 0, end: 3, text: 'today we discussed', paragraph: true },
    { id: 'b', start: 3, end: 6, text: 'the budget,   ', paragraph: false },
    {
      id: 'c',
      start: 6,
      end: 9,
      text: 'and the schedule. next time\nwe will review the results',
      paragraph: false,
    },
    { id: 'd', start: 9, end: 11, text: 'together, ', paragraph: true },
  ]
  const formatted = formatSentences(sources)
  assert.deepEqual(
    formatted.map((segment) => segment.text),
    [
      'Today we discussed the budget, and the schedule.',
      'Next time we will review the results together.',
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
      text: '? Yes.  Dziękuję!\nNähdään',
      paragraph: true,
    },
  ])
  assert.deepEqual(
    formatted.map((segment) => segment.text),
    ['Was it 3.5?', 'Yes.', 'Dziękuję!', 'Nähdään.'],
  )
})

test('formatting capitalizes the first letter after an opening quote using the transcript locale', () => {
  const formatted = formatSentences(
    [{ ...prior, text: '“istanbul güzel.” sonra İzmir.' }],
    'tr',
  )
  assert.deepEqual(
    formatted.map((segment) => segment.text),
    ['“İstanbul güzel.”', 'Sonra İzmir.'],
  )
})
