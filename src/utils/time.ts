export function clock(seconds: number, precision?: 'srt' | 'vtt') {
  const time = Math.max(
    0,
    Math.floor((Number.isFinite(seconds) ? seconds : 0) * 1000),
  )
  const pad = (value: number) => String(value).padStart(2, '0')
  const base = [
    Math.floor(time / 3600000),
    Math.floor(time / 60000) % 60,
    Math.floor(time / 1000) % 60,
  ]
    .map(pad)
    .join(':')
  if (!precision) return base
  return (
    base +
    (precision === 'srt' ? ',' : '.') +
    String(time % 1000).padStart(3, '0')
  )
}

export function shortDate(iso: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
  }).format(new Date(iso))
}

export function countWords(text: string) {
  let total = 0
  for (const word of new Intl.Segmenter(undefined, {
    granularity: 'word',
  }).segment(text)) {
    if (word.isWordLike) total++
  }
  return total
}
