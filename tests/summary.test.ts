import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  listOllamaModels,
  ollamaOrigin,
  summarizeLocally,
} from '../src/services/summaryService'
import {
  plainTextSummary,
  splitSummaryInput,
  transcriptHighlights,
  usableSummary,
} from '../src/utils/summary'

test('model discovery uses the local tags endpoint and ignores cloud models and duplicates', async (context) => {
  const fetch = context.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      models: [
        { name: 'qwen3:8b' },
        { model: 'gemma3:4b' },
        { name: 'gemma3:4b' },
        { name: 'gpt-oss:120b-cloud' },
        { name: 'remote-alias', remote_host: 'https://example.test' },
      ],
    }),
  )
  assert.deepEqual(await listOllamaModels(new AbortController().signal), [
    'gemma3:4b',
    'qwen3:8b',
  ])
  const [[url, options]] = fetch.mock.calls.map((call) => call.arguments)
  assert.equal(url, ollamaOrigin + '/api/tags')
  assert.equal(options?.method ?? 'GET', 'GET')
  assert.equal(options?.body, undefined)
})

test('the transcript never reaches a remote, missing, or embedding-only Ollama model', async (context) => {
  const request = {
    text: 'The model railway club left a note about spare batteries.',
  }
  for (const response of [
    () =>
      Response.json({ remote_host: 'https://example.test', model_info: {} }),
    () => Response.json({ error: 'model not found' }, { status: 404 }),
    () => Response.json({ model_info: {}, capabilities: ['embedding'] }),
  ]) {
    const fetch = context.mock.method(globalThis, 'fetch', async () =>
      response(),
    )
    try {
      await assert.rejects(
        () =>
          summarizeLocally(
            request,
            'qwen3:4b',
            new AbortController().signal,
            () => undefined,
            () =>
              assert.fail('Whisper should remain loaded if preflight fails'),
          ),
        /remote model|could not open qwen3:4b.*ollama show qwen3:4b|does not generate text/u,
      )
      assert.equal(fetch.mock.callCount(), 1)
      const [url, options] = fetch.mock.calls[0].arguments
      assert.equal(url, ollamaOrigin + '/api/show')
      assert.equal(options?.body, JSON.stringify({ model: 'qwen3:4b' }))
      assert.equal(options?.redirect, 'error')
    } finally {
      fetch.mock.restore()
    }
  }
})

test('a transcript that fits is inserted once into a single Ollama generate request', async (context) => {
  const text = 'The astronomy club will set out chairs after lunch.\n'
    .repeat(240)
    .trim()
  const summary =
    '## Summary\n\n- The astronomy club will set out chairs after lunch.'
  const fetch = context.mock.method(
    globalThis,
    'fetch',
    async (url: RequestInfo | URL, options?: RequestInit) => {
      if (url === ollamaOrigin + '/api/show')
        return Response.json({
          model_info: {
            'general.architecture': 'qwen3',
            'qwen3.context_length': 65536,
          },
        })
      assert.equal(url, ollamaOrigin + '/api/generate')
      const body = JSON.parse(String(options?.body))
      assert.equal(
        body.prompt,
        `Summarize this meeting.\n<transcript>${text}</transcript>`,
      )
      assert.equal(body.stream, false)
      assert.deepEqual(body.options, {
        temperature: 0.1,
        top_p: 0.9,
        top_k: 40,
        num_ctx: 32768,
        num_predict: 4096,
        repeat_penalty: 1.05,
      })
      return Response.json({ done: true, response: summary })
    },
  )
  const result = await summarizeLocally(
    {
      text,
      prompt:
        'Summarize this meeting.\n<transcript>{{transcript}}</transcript>',
    },
    'qwen3:4b',
    new AbortController().signal,
    () => undefined,
    () => undefined,
  )
  assert.equal(fetch.mock.callCount(), 2)
  assert.deepEqual(result, { text: summary, extractive: false })
})

test('long summaries send all sections to loopback and combine the notes', async (context) => {
  const text = Array.from(
    { length: 2200 },
    (_, index) =>
      `Item ${index + 1}. The volunteers approved a new route for the garden tour.
`,
  ).join('')
  const reply =
    'The volunteers approved the garden tour route and agreed to print new maps.'
  const calls: string[] = []
  const fetch = context.mock.method(
    globalThis,
    'fetch',
    async (url: RequestInfo | URL, options?: RequestInit) => {
      assert.ok(String(url).startsWith(ollamaOrigin + '/api/'))
      if (url === ollamaOrigin + '/api/show')
        return Response.json({ model_info: {} })
      const body = JSON.parse(String(options?.body))
      assert.equal(body.model, 'qwen3:4b')
      assert.equal(body.stream, false)
      calls.push(body.prompt)
      return Response.json({ done: true, response: reply })
    },
  )
  let released = 0
  const result = await summarizeLocally(
    { text, language: 'English' },
    'qwen3:4b',
    new AbortController().signal,
    () => undefined,
    () => {
      released += 1
    },
  )
  assert.equal(fetch.mock.callCount(), 1 + calls.length)
  assert.equal(released, 1)
  const sections = calls.filter((prompt) =>
    prompt.startsWith('Extract the main facts'),
  )
  assert.ok(sections.length > 4)
  assert.equal(
    sections
      .map(
        (prompt) => prompt.split('<transcript>')[1].split('</transcript>')[0],
      )
      .join('')
      .replace(/\s/g, ''),
    text.replace(/\s/g, ''),
  )
  assert.match(calls[sections.length], /Merge these notes/u)
  assert.match(
    calls.at(-1)!,
    /Summary, Key Points, Decisions, Action Items and Open Questions/u,
  )
  assert.deepEqual(result, { text: reply, extractive: false })
})

test('a failed section still contributes source material and a failed final draft is retried', async (context) => {
  const firstFact =
    'The garden club may install a separate rain gauge near the orchard.'
  const secondFact =
    'The volunteers plan to label the raised beds before the open day.'
  const text = (firstFact + '\n').repeat(280) + (secondFact + '\n').repeat(280)

  const calls: string[] = []
  const generated =
    'The garden club discussed a rain gauge and labels for the raised beds.'
  context.mock.method(
    globalThis,
    'fetch',
    async (url: RequestInfo | URL, options?: RequestInit) => {
      if (url === ollamaOrigin + '/api/show')
        return Response.json({ model_info: {} })
      calls.push(JSON.parse(String(options?.body)).prompt)
      const instruction = calls.at(-1)!
      const reply =
        calls.length === 1
          ? ''
          : instruction.startsWith('Extract the main facts')
            ? secondFact
            : instruction.includes('Keep the summary shorter')
              ? `## Summary\n\n- **${generated}**`
              : 'Lantern, '.repeat(30)
      return Response.json({ done: true, response: reply })
    },
  )
  const stages: string[] = []
  const prompt = 'Focus on the equipment requests and next steps.'
  const result = await summarizeLocally(
    { text, language: 'English', prompt },
    'qwen3:4b',
    new AbortController().signal,
    (stage) => stages.push(stage),
    () => undefined,
  )

  assert.equal(calls.length, 4)
  assert.ok(calls[0].includes(prompt))
  assert.ok(calls.at(-2)?.startsWith(prompt))
  assert.ok(calls.at(-1)?.startsWith(`${prompt}\n\nKeep the summary shorter`))
  assert.ok(calls.at(-1)?.includes(firstFact))
  assert.ok(calls.at(-1)?.includes(secondFact))
  assert.ok(stages.includes('Retrying summary with a shorter format'))
  assert.deepEqual(result, {
    text: `## Summary\n\n- **${generated}**`,
    extractive: false,
  })
})

test('plain text summaries preserve identifiers and links while removing Markdown syntax', () => {
  const formatted =
    '## C#\r\n\r\n1. **Approve** `release_candidate`.\r\n- See [the plan](https://example.test/plan).\r\n\r\n> _Keep #172 open._'
  assert.equal(
    plainTextSummary(formatted),
    'C#\n\n1 — Approve release_candidate.\n• See the plan (https://example.test/plan).\n\nKeep #172 open.',
  )
})

test('an unusable final response leaves highlights as an explicit choice', async (context) => {
  const fetch = context.mock.method(
    globalThis,
    'fetch',
    async (url: RequestInfo | URL) => {
      if (url === ollamaOrigin + '/api/show')
        return Response.json({ model_info: {} })
      return Response.json({ done: true, response: '' })
    },
  )
  await assert.rejects(
    () =>
      summarizeLocally(
        { text: 'The pottery club will test a new glaze next week.' },
        'qwen3:4b',
        new AbortController().signal,
        () => undefined,
        () => undefined,
      ),
    /after two attempts.*Show transcript highlights/u,
  )
  assert.equal(fetch.mock.callCount(), 3)
})

test('a summary stopped by the output limit is regenerated with a shorter output target', async (context) => {
  const budgets: number[] = []
  const partial = 'The planetarium workshop will begin when the'
  const complete =
    'The planetarium workshop still needs a start date and a ticket deadline.'
  context.mock.method(
    globalThis,
    'fetch',
    async (url: RequestInfo | URL, options?: RequestInit) => {
      if (url === ollamaOrigin + '/api/show')
        return Response.json({ model_info: {} })
      const body = JSON.parse(String(options?.body))
      budgets.push(body.options.num_predict)
      assert.ok(
        body.prompt.includes('Focus on scheduling the planetarium workshop.'),
      )
      const first = budgets.length === 1
      return Response.json({
        done: true,
        done_reason: first ? 'length' : 'stop',
        response: first ? partial : complete,
      })
    },
  )
  const stages: string[] = []
  const result = await summarizeLocally(
    {
      text: 'The planetarium volunteers have not settled on a start date or a deadline to buy tickets.',
      language: 'English',
      prompt: 'Focus on scheduling the planetarium workshop.',
    },
    'qwen3:4b',
    new AbortController().signal,
    (stage) => stages.push(stage),
    () => undefined,
  )
  assert.equal(budgets.length, 2)
  assert.deepEqual(budgets, [4096, 4096])
  assert.ok(stages.includes('Retrying summary with a shorter output target'))
  assert.deepEqual(result, { text: complete, extractive: false })
})

test('a second length-limited response reports an error instead of returning partial text', async (context) => {
  const fetch = context.mock.method(
    globalThis,
    'fetch',
    async (url: RequestInfo | URL) => {
      if (url === ollamaOrigin + '/api/show')
        return Response.json({ model_info: {} })
      return Response.json({
        done: true,
        done_reason: 'length',
        response: 'The planetarium workshop will begin when the',
      })
    },
  )
  await assert.rejects(
    () =>
      summarizeLocally(
        {
          text: 'The volunteers discussed the planetarium workshop and left the schedule open.',
        },
        'qwen3:4b',
        new AbortController().signal,
        () => undefined,
        () => undefined,
      ),
    /output limit before finishing the summary/u,
  )
  assert.equal(fetch.mock.callCount(), 3)
})

test('summary chunks preserve every part of a long English transcript in order', () => {
  const transcript = Array.from(
    { length: 270 },
    (_, index) =>
      `${index + 1}. The café closes at six. Save two chairs for the quiz.\n`,
  ).join('')
  const chunks = splitSummaryInput(transcript)
  assert.ok(chunks.length > 1)
  assert.ok(
    chunks.every((chunk) => new TextEncoder().encode(chunk).length <= 6400),
  )
  assert.equal(
    chunks.join('').replace(/\s/g, ''),
    transcript.replace(/\s/g, ''),
  )
})

test('rejects repeated English words and phrases while accepting distinct meeting notes', () => {
  assert.equal(
    usableSummary('Lantern, ' + 'lantern, '.repeat(65) + 'lante'),
    false,
  )
  assert.equal(
    usableSummary('The paper lanterns will stay up. '.repeat(6)),
    false,
  )
  assert.equal(
    usableSummary(
      'We will inspect the new kite tomorrow morning. We will inspect the new kite tomorrow morning.',
    ),
    false,
  )
  assert.equal(usableSummary(''), false)
  assert.equal(usableSummary('Lantern.', 8), false)
  assert.equal(
    usableSummary(
      'The shop will order new rolls of paper. The art club will test the inks on Tuesday. Volunteers will assign shifts at the next meeting.',
    ),
    true,
  )
})

test('fallback selects distinct source excerpts across an English transcript in order', () => {
  const transcript = [
    'Yes.',
    'The book club reserved the upstairs room for the autumn swap.',
    'The book club reserved the upstairs room for the autumn swap.',
    'The library will lend us folding tables for the courtyard.',
    'Two volunteers will collect leftover books on Sunday evening.',
    'Thanks.',
  ].join('\n')
  const excerpts = transcriptHighlights(transcript)
    .split('\n\n')
    .map((line) => line.slice(2))
  assert.deepEqual(excerpts, [
    transcript.split('\n')[1],
    transcript.split('\n')[3],
    transcript.split('\n')[4],
  ])
  assert.equal(transcriptHighlights('Thanks.'), 'Thanks.')
})

test('summary chunking keeps Unicode characters intact without spaces', () => {
  const letter = String.fromCodePoint(0x1d504)
  const transcript = letter.repeat(2400)
  const chunks = splitSummaryInput(transcript)
  assert.ok(
    chunks.every((chunk) =>
      [...chunk].every((character) => character === letter),
    ),
  )
  assert.equal(chunks.join(''), transcript)
  assert.deepEqual(splitSummaryInput(' \n '), [])
})
