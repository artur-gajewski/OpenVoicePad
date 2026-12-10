import type { ChunkRef, Recognition, Segment } from '../types'

const tokenPattern = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu
const words = (value: string) => [...value.matchAll(tokenPattern)]
const normalize = (value: string) => value.normalize('NFKC').toLowerCase()

export function trimOverlap(previous: string, next: string, maxWords = 20) {
  const left = words(previous)
  const right = words(next)
  for (
    let length = Math.min(left.length, right.length, maxWords);
    length >= 1;
    length--
  ) {
    if (
      !left
        .slice(-length)
        .every((word, i) => normalize(word[0]) === normalize(right[i][0]))
    )
      continue
    const nextWord = right[length]
    return nextWord ? next.slice(nextWord.index) : ''
  }
  return next
}

export function appendRecognition(
  previous: Segment[],
  recognition: Recognition,
  job: ChunkRef,
  paragraphs: boolean,
  pauseThreshold: number,
  rawTail = '',
): Segment[] {
  const result: Segment[] = []
  let last = previous.at(-1)
  const boundary = job.start + job.overlap
  const end = job.start + job.seconds
  const chunks = recognition.chunks.length
    ? recognition.chunks
    : [
        {
          text: recognition.text,
          timestamp: [0, job.seconds] as [number, number],
        },
      ]
  let canOverlap = job.overlap > 0

  for (const chunk of chunks) {
    let text = chunk.text.trim()
    if (!text) continue
    let start = job.start + Math.max(0, chunk.timestamp[0] || 0)
    const stop = Math.min(end, job.start + (chunk.timestamp[1] ?? job.seconds))
    if (canOverlap && stop <= boundary + 0.02) continue
    if (canOverlap && start < boundary + 0.4) {
      text = trimOverlap(
        rawTail ||
          previous
            .slice(-3)
            .map((item) => item.text)
            .join(' '),
        text,
        Math.ceil(job.overlap * 7),
      )
    }
    canOverlap = false
    if (!text) continue
    start = Math.max(start, last?.end ?? 0)
    if (start >= stop) continue
    const paragraph =
      !last || (paragraphs && start - last.end >= pauseThreshold)
    last = {
      id: `${job.id}-${result.length}`,
      start,
      end: stop,
      text,
      paragraph,
    }
    result.push(last)
  }
  return result
}

export function spokenText(segments: Segment[], paragraphs = true) {
  return segments
    .filter((item) => item.text.trim())
    .map(
      (item, index) =>
        (index === 0
          ? ''
          : paragraphs && item.paragraph
            ? '\n\n'
            : paragraphs && item.lineBreak
              ? '\n'
              : ' ') + item.text.trim(),
    )
    .join('')
}

const sentenceEnd = /(?:[.!?]+["'’”»\])}]*?(?=\s|$)|[。！？]+[”’」』】）]*)/gu
const startsWithPunctuation = /^[,.;:!?。！？]/u

export function formatSentences(
  segments: Segment[],
  locale?: string,
): Segment[] {
  const spans: { source: Segment; from: number; to: number }[] = []
  const parts: string[] = []
  let length = 0
  for (const source of segments) {
    const text = source.text.trim().replace(/\s+/gu, ' ')
    if (!text) continue
    if (length && !startsWithPunctuation.test(text)) {
      parts.push(' ')
      length++
    }
    spans.push({ source, from: length, to: length + text.length })
    parts.push(text)
    length += text.length
  }

  const text = parts.join('')
  const result: Segment[] = []
  let from = 0
  let spanIndex = 0
  function timeAt(
    { source, from, to }: (typeof spans)[number],
    offset: number,
  ) {
    if (offset === from) return source.start
    if (offset === to) return source.end
    // Whisper timestamps cover the source segment as a whole, so a sentence
    // boundary inside the segment needs an estimated time.
    return (
      source.start +
      ((source.end - source.start) * (offset - from)) / (to - from)
    )
  }

  function append(to: number, trailing = false) {
    if (from >= to) return
    while (text[from] === ' ') from++
    if (from >= to) return
    while (spans[spanIndex].to <= from) spanIndex++
    const first = spans[spanIndex]
    while (spans[spanIndex].to < to) spanIndex++
    const last = spans[spanIndex]
    const phrase = text
      .slice(from, to)
      .replace(/\p{L}/u, (letter) => letter.toLocaleUpperCase(locale))
    result.push({
      id:
        from === first.from
          ? first.source.id
          : `${first.source.id}-sentence-${from - first.from}`,
      start: timeAt(first, from),
      end: timeAt(last, to),
      text: trailing ? phrase.replace(/[,;:]+$/u, '') + '.' : phrase,
      paragraph:
        result.length === 0 || (from === first.from && first.source.paragraph),
      lineBreak: true,
    })
    from = to
  }

  for (const boundary of text.matchAll(sentenceEnd))
    append(boundary.index + boundary[0].length)
  append(text.length, true)
  return result
}
