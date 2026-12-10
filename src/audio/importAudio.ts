import { mixChannels, Resampler } from './resampler'

export interface AudioInput {
  duration: number
  blocks: AsyncIterable<Float32Array<ArrayBuffer>>
}

const blockSeconds = 0.2
const maxCompressedBytes = 160 * 1024 ** 2

async function wavInput(file: File): Promise<AudioInput | undefined> {
  const riff = new DataView(await file.slice(0, 12).arrayBuffer())
  if (
    riff.byteLength < 12 ||
    riff.getUint32(0) !== 0x52494646 ||
    riff.getUint32(8) !== 0x57415645
  )
    return
  let cursor = 12
  let format: DataView | undefined
  let dataStart = 0
  let dataSize = 0
  while (cursor + 8 <= file.size) {
    const header = new DataView(
      await file.slice(cursor, cursor + 8).arrayBuffer(),
    )
    const type = header.getUint32(0)
    const size = header.getUint32(4, true)
    cursor += 8
    if (type === 0x666d7420 && size >= 16)
      format = new DataView(
        await file.slice(cursor, cursor + Math.min(size, 40)).arrayBuffer(),
      )
    if (type === 0x64617461) {
      dataStart = cursor
      dataSize = Math.min(size, file.size - cursor)
      if (format) break
    }
    cursor += size + (size % 2)
  }
  if (!format || !dataStart) return
  let encoding = format.getUint16(0, true)
  if (encoding === 0xfffe && format.byteLength >= 40)
    encoding = format.getUint16(24, true)
  const channels = format.getUint16(2, true)
  const rate = format.getUint32(4, true)
  const stride = format.getUint16(12, true)
  const bits = format.getUint16(14, true)
  if (
    !channels ||
    !rate ||
    !stride ||
    stride < (channels * bits) / 8 ||
    channels > 32 ||
    rate > 384000
  )
    return
  if (!(
    (encoding === 1 && [8, 16, 24, 32].includes(bits)) ||
    (encoding === 3 && bits === 32)
  ))
    return

  const frames = Math.floor(dataSize / stride)
  const batch = Math.round(rate * blockSeconds)
  const sampleBytes = bits / 8
  function readSample(view: DataView, offset: number) {
    if (encoding === 3) return view.getFloat32(offset, true) || 0
    if (bits === 8) return (view.getUint8(offset) - 128) / 128
    if (bits === 16) return view.getInt16(offset, true) / 32768
    if (bits === 24)
      return (
        ((view.getUint8(offset) << 8) |
          (view.getUint8(offset + 1) << 16) |
          (view.getUint8(offset + 2) << 24)) /
        2147483648
      )
    return view.getInt32(offset, true) / 2147483648
  }

  return {
    duration: frames / rate,
    blocks: (async function* () {
      const converter = new Resampler(rate)
      const window = batch * 20
      for (let first = 0; first < frames; first += window) {
        const last = Math.min(frames, first + window)
        const view = new DataView(
          await file
            .slice(dataStart + first * stride, dataStart + last * stride)
            .arrayBuffer(),
        )
        for (let frame = first; frame < last; frame += batch) {
          const mono = new Float32Array(Math.min(batch, last - frame))
          for (let i = 0; i < mono.length; i++) {
            let sum = 0
            for (let j = 0; j < channels; j++)
              sum += readSample(
                view,
                (frame - first + i) * stride + j * sampleBytes,
              )
            mono[i] = Math.max(-1, Math.min(1, sum / channels))
          }
          yield converter.push(mono)
        }
      }
    })(),
  }
}

export async function openAudio(file: File): Promise<AudioInput> {
  const wav = await wavInput(file)
  if (wav) return wav
  if (file.size > maxCompressedBytes) {
    throw new Error(
      'This file exceeds the 160 MiB browser decode limit. Convert it to PCM WAV or split it into smaller files.',
    )
  }

  const context = new AudioContext({ sampleRate: 16000 })
  let buffer: AudioBuffer
  try {
    buffer = await context.decodeAudioData(await file.arrayBuffer())
  } catch {
    throw new Error(
      'The browser could not decode this file. Try a PCM WAV or a supported MP3, M4A, OGG, WebM or FLAC file.',
    )
  } finally {
    await context.close().catch(() => undefined)
  }
  if (buffer.length * buffer.numberOfChannels * 4 > 256 * 1024 ** 2) {
    throw new Error(
      'The decoded audio exceeds the browser memory limit. Convert it to PCM WAV or split it into shorter files.',
    )
  }
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
    buffer.getChannelData(i),
  )
  return {
    duration: buffer.duration,
    blocks: (async function* () {
      const resampler = new Resampler(buffer.sampleRate)
      const batch = Math.round(buffer.sampleRate * blockSeconds)
      for (let i = 0; i < buffer.length; i += batch) {
        const end = Math.min(buffer.length, i + batch)
        yield resampler.push(
          mixChannels(
            channels.map((channel) => channel.subarray(i, end)),
            end - i,
          ),
        )
      }
    })(),
  }
}
