export function splitSummaryInput(text: string, maxBytes = 6400) {
  const chunks: string[] = []
  // Qwen's byte-level tokenizer uses at most one token per source byte.
  // Keep room for the chat template, generation instructions and answer.
  let start = 0
  while (start < text.length) {
    let end = start
    let bytes = 0
    let sentenceBreak = 0
    let wordBreak = 0
    while (end < text.length) {
      const codePoint = text.codePointAt(end)!
      const width =
        codePoint < 0x80
          ? 1
          : codePoint < 0x800
            ? 2
            : codePoint < 0x10000
              ? 3
              : 4
      if (bytes + width > maxBytes) break
      if (bytes >= maxBytes * 0.7 && /\s/u.test(text[end])) {
        wordBreak = end
        if (text[end] === '\n' || /[.!?。！？]/u.test(text[end - 1]))
          sentenceBreak = end
      }
      bytes += width
      end += width === 4 ? 2 : 1
    }
    if (end < text.length) end = sentenceBreak || wordBreak || end
    const chunk = text.slice(start, end).trim()
    if (chunk) chunks.push(chunk)
    start = end
  }
  return chunks
}

export function plainTextSummary(text: string) {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/^[ \t]*(?:`{3,}|~{3,})[^\n]*\n?/gm, '')
    .replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,}|={3,})[ \t]*$/gm, '')
    .replace(/^[ \t]*#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/gm, '$1')
    .replace(/^([ \t]*)[-+*][ \t]+/gm, '$1• ')
    .replace(/^([ \t]*)(\d{1,9})[.)][ \t]+/gm, '$1$2 — ')
    .replace(/^[ \t]*>[ \t]+/gm, '')
    .replace(/!?\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/(\*{1,3}|~~)(?=\S)([^*~\n]+?)(?<=\S)\1/g, '$2')
    .replace(
      /(?<![\p{L}\p{N}_])(_{1,3})(?=\S)([^\n]+?)(?<=\S)\1(?![\p{L}\p{N}_])/gu,
      '$2',
    )
    .replace(/\n(?:[ \t]*\n){2,}/g, '\n\n')
    .trim()
}

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

function summaryWords(text: string) {
  return Array.from(wordSegmenter.segment(text.normalize('NFKC').toLowerCase()))
    .filter((part) => part.isWordLike)
    .map((part) => part.segment)
}

export function usableSummary(text: string, minimumWords = 1) {
  const words = summaryWords(text)
  if (words.length < minimumWords) return false

  // A repeated word, short phrase or sentence can take over the output.
  const counts = new Map<string, number>()
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1)
  if (
    words.length >= 6 &&
    [...counts.values()].some((count) => count >= words.length * 0.45)
  )
    return false

  for (let size = 1; size <= 8; size += 1) {
    let matches = 0
    for (let index = size; index < words.length; index += 1) {
      matches = words[index] === words[index - size] ? matches + 1 : 0
      if (matches >= Math.max(4, size * 2)) return false
    }
  }
  const sentences = new Set<string>()
  for (const sentence of text.split(/\n+|(?<=[.!?。！？])\s+/u)) {
    const key = summaryWords(sentence).join(' ')
    if (key.length < 24) continue
    if (sentences.has(key)) return false
    sentences.add(key)
  }
  return true
}

export function transcriptHighlights(
  text: string,
  limit = 8,
  excerptLength = 400,
) {
  function shorten(sentence: string) {
    const characters = Array.from(sentence)
    if (characters.length <= excerptLength) return sentence
    const excerpt = characters.slice(0, excerptLength - 1).join('')
    const wordBoundary = excerpt.lastIndexOf(' ')
    return `${wordBoundary > excerptLength * 0.7 ? excerpt.slice(0, wordBoundary) : excerpt}…`
  }
  const seen = new Set<string>()
  const passages = new Intl.Segmenter(undefined, { granularity: 'sentence' })
  const candidates = text
    .split('\n')
    .flatMap((line) =>
      Array.from(passages.segment(line), ({ segment }) => segment.trim()),
    )
    .flatMap((sentence) => {
      const words = summaryWords(sentence)
      const key = words.join(' ')
      if (words.length < 5 || seen.has(key) || !usableSummary(sentence))
        return []
      seen.add(key)
      return [{ sentence, words }]
    })
  if (!candidates.length) return shorten(text.trim())

  const frequencies = new Map<string, number>()
  for (const { words } of candidates) {
    for (const word of new Set(words)) {
      if (word.length >= 4)
        frequencies.set(word, (frequencies.get(word) ?? 0) + 1)
    }
  }

  const scores = candidates.map(({ words }) => {
    let score = 0
    for (const word of new Set(words)) {
      score += Math.min(frequencies.get(word) ?? 0, 5)
    }
    return score / Math.sqrt(words.length)
  })
  const count = Math.min(limit, candidates.length)
  // Sample throughout the meeting while keeping excerpts in transcript order.
  return Array.from({ length: count }, (_, section) => {
    const start = Math.floor((section * candidates.length) / count)
    const end = Math.floor(((section + 1) * candidates.length) / count)
    let best = start
    for (let index = start + 1; index < end; index += 1) {
      if (scores[index] > scores[best]) best = index
    }
    const { sentence } = candidates[best]
    return `• ${shorten(sentence.replace(/^[\s•–-]+/u, ''))}`
  }).join('\n\n')
}
