import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AudioChunker } from '../src/audio/audioBuffer'
import { mixChannels, Resampler, sampleRate } from '../src/audio/resampler'
import { openAudio } from '../src/audio/importAudio'

test('resampling 44.1 kHz is consistent across input block boundaries', () => {
  const input = Float32Array.from({ length: 44100 }, (_, i) => Math.sin(i / 30))
  const whole = new Resampler(44100).push(input)
  const streaming = new Resampler(44100)
  const first = streaming.push(input.subarray(0, 15999))
  const next = streaming.push(input.subarray(15999))
  assert.equal(whole.length, sampleRate)
  assert.deepEqual([...first, ...next], [...whole])
})

test('16 kHz conversion averages channels and limits input gain', () => {
  const result = mixChannels(
    [new Float32Array([1, 0.75]), new Float32Array([-1, 0.75])],
    2,
    2,
  )
  assert.deepEqual([...result], [0, 1])
  assert.deepEqual(new Resampler(sampleRate).push(result), result)
})

test('the chunker timestamps overlapping audio and flushes the final partial chunk once', () => {
  const chunker = new AudioChunker({
    chunkSeconds: 5,
    overlap: 1,
    vad: false,
    silenceThreshold: 0.01,
  })
  const pcm = new Float32Array(sampleRate)
  let first
  for (let i = 0; i < 5; i++) first = chunker.push(pcm)
  assert.equal(first?.start, 0)
  assert.equal(first?.pcm.length, 5 * sampleRate)
  assert.equal(chunker.push(pcm), undefined)
  const tail = chunker.flush()
  assert.equal(tail?.start, 4)
  assert.equal(tail?.overlap, 1)
  assert.equal(tail?.pcm.length, 2 * sampleRate)
  assert.equal(chunker.duration, 6)
  assert.equal(chunker.flush(), undefined)
})

test('silence advances the recording clock without entering recognition', () => {
  const chunker = new AudioChunker({
    chunkSeconds: 8,
    overlap: 1.2,
    vad: true,
    silenceThreshold: 0.008,
  })
  let chunk
  for (let i = 0; i < 5; i++) chunk = chunker.push(new Float32Array(sampleRate))
  assert.equal(chunk?.speech, false)
  assert.equal(chunker.duration, 5)
  chunker.push(new Float32Array(sampleRate).fill(0.12))
  const tail = chunker.flush()
  assert.equal(tail?.start, 5)
  assert.equal(tail?.overlap, 0)
  assert.equal(tail?.speech, true)
})

test('PCM WAV import streams stereo audio as mono 16 kHz blocks', async () => {
  const rate = 48000
  const frames = rate / 2
  const wave = Buffer.alloc(44 + frames * 4)
  wave.write('RIFF', 0)
  wave.writeUInt32LE(wave.length - 8, 4)
  wave.write('WAVEfmt ', 8)
  wave.writeUInt32LE(16, 16)
  wave.writeUInt16LE(1, 20)
  wave.writeUInt16LE(2, 22)
  wave.writeUInt32LE(rate, 24)
  wave.writeUInt32LE(rate * 4, 28)
  wave.writeUInt16LE(4, 32)
  wave.writeUInt16LE(16, 34)
  wave.write('data', 36)
  wave.writeUInt32LE(frames * 4, 40)
  for (let frame = 0; frame < frames; frame++) {
    wave.writeInt16LE(16384, 44 + frame * 4)
  }
  const audio = await openAudio(new File([wave], 'sample.wav'))
  assert.equal(audio.duration, 0.5)
  const lengths = []
  for await (const block of audio.blocks) {
    assert.equal(block[0], 0.25)
    lengths.push(block.length)
  }
  assert.deepEqual(lengths, [3200, 3200, 1600])
})
