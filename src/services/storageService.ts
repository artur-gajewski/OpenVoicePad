import type { ChunkRef, AudioJob, Session } from '../types'

const dbName = 'openvoicepad'
type StoreName = 'sessions' | 'jobs' | 'pcm' | 'audio'
let connection: Promise<IDBDatabase> | undefined

function open() {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName, 1)
      request.onupgradeneeded = () => {
        const db = request.result
        db.createObjectStore('sessions', { keyPath: 'id' })
        db.createObjectStore('jobs', { keyPath: 'id' }).createIndex(
          'session',
          'sessionId',
        )
        db.createObjectStore('pcm')
        db.createObjectStore('audio', {
          keyPath: ['sessionId', 'start'],
        }).createIndex('session', 'sessionId')
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          db.close()
          connection = undefined
        }
        resolve(db)
      }
      request.onerror = () => reject(request.error)
      request.onblocked = () =>
        reject(
          new Error(
            'Close other OpenVoicePad tabs and reload to open local storage.',
          ),
        )
    }).catch((error) => {
      connection = undefined
      throw error
    })
  }
  return connection
}

function value<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function write(
  stores: StoreName[],
  apply: (transaction: IDBTransaction) => void,
) {
  const db = await open()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(stores, 'readwrite')
    transaction.oncomplete = () => resolve()
    transaction.onabort = () =>
      reject(
        transaction.error ??
          new Error('Local storage transaction was interrupted.'),
      )
    try {
      apply(transaction)
    } catch (error) {
      transaction.abort()
      reject(error)
    }
  })
}

export const saveSession = (session: Session) =>
  write(['sessions'], (tx) => {
    tx.objectStore('sessions').put(session)
  })

export async function listSessions(): Promise<Session[]> {
  const db = await open()
  return value(db.transaction('sessions').objectStore('sessions').getAll())
}

export async function listJobs(id: string): Promise<ChunkRef[]> {
  const db = await open()
  const jobs: ChunkRef[] = await value(
    db.transaction('jobs').objectStore('jobs').index('session').getAll(id),
  )
  return jobs.sort((a, b) => a.start - b.start)
}

export function storeJob({ pcm, ...ref }: AudioJob) {
  return write(['jobs', 'pcm'], (tx) => {
    tx.objectStore('jobs').add(ref)
    tx.objectStore('pcm').add(pcm, ref.id)
  })
}

export async function jobSamples(
  id: string,
): Promise<Float32Array<ArrayBuffer>> {
  const db = await open()
  const pcm = await value(db.transaction('pcm').objectStore('pcm').get(id))
  if (!pcm) throw new Error('Pending audio is missing from local storage.')
  return pcm
}

function encodePcm(samples: Float32Array) {
  const buffer = new ArrayBuffer(samples.length * 2)
  const data = new DataView(buffer)
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]))
    data.setInt16(i * 2, sample * (sample < 0 ? 32768 : 32767), true)
  }
  return buffer
}

/** Transcript checkpoint and removal of the processed audio are atomic. */
export function finishJob(
  job: ChunkRef,
  session?: Session,
  original?: Float32Array,
) {
  const audio = original && encodePcm(original)
  return write(['jobs', 'pcm', 'sessions', 'audio'], (tx) => {
    if (session) tx.objectStore('sessions').put(session)
    if (audio)
      tx.objectStore('audio').put({
        sessionId: job.sessionId,
        start: job.start,
        data: audio,
      })
    tx.objectStore('jobs').delete(job.id)
    tx.objectStore('pcm').delete(job.id)
  })
}

export function deleteSession(id: string) {
  return write(['sessions', 'jobs', 'pcm', 'audio'], (tx) => {
    tx.objectStore('sessions').delete(id)
    const jobs = tx.objectStore('jobs').index('session').openKeyCursor(id)
    jobs.onsuccess = () => {
      const cursor = jobs.result
      if (!cursor) return
      tx.objectStore('jobs').delete(cursor.primaryKey)
      tx.objectStore('pcm').delete(cursor.primaryKey)
      cursor.continue()
    }
    const audio = tx.objectStore('audio').index('session').openKeyCursor(id)
    audio.onsuccess = () => {
      const cursor = audio.result
      if (!cursor) return
      tx.objectStore('audio').delete(cursor.primaryKey)
      cursor.continue()
    }
  })
}

export function clearDatabase() {
  return write(['sessions', 'jobs', 'pcm', 'audio'], (tx) => {
    for (const name of tx.objectStoreNames) tx.objectStore(name).clear()
  })
}

export async function sessionAudio(id: string) {
  const db = await open()
  const records = await value(
    db.transaction('audio').objectStore('audio').index('session').getAll(id),
  )
  const length = records.reduce(
    (sum, record) => sum + record.data.byteLength,
    0,
  )
  if (!length) throw new Error('This session has no saved audio.')
  const header = new DataView(new ArrayBuffer(44))
  const label = (offset: number, tag: string) => {
    for (let i = 0; i < tag.length; i++)
      header.setUint8(offset + i, tag.charCodeAt(i))
  }
  label(0, 'RIFF')
  header.setUint32(4, length + 36, true)
  label(8, 'WAVEfmt ')
  header.setUint32(16, 16, true)
  header.setUint16(20, 1, true)
  header.setUint16(22, 1, true)
  header.setUint32(24, 16000, true)
  header.setUint32(28, 32000, true)
  header.setUint16(32, 2, true)
  header.setUint16(34, 16, true)
  label(36, 'data')
  header.setUint32(40, length, true)
  return new Blob([header.buffer, ...records.map((record) => record.data)], {
    type: 'audio/wav',
  })
}
