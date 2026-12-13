#!/usr/bin/env node
// FluxPack Core — single-file local archive tool. Node.js >=24, no dependencies.
import { Worker, workerData, parentPort } from 'node:worker_threads'
import * as fs from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomBytes, createHash } from 'node:crypto'
import { gzipSync, gunzipSync, brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib'

export const VERSION = '1.0.0'
const BLOCK = 256 * 1024
const SLOTS = 64
const LEGACY_MAX = 64 * 1024 ** 2
const DEFAULT_LIMIT = 8 * 1024 ** 3
const profiles = ['fast', 'balanced', 'dense']
const hash = () => createHash('sha256')
const digest = data => hash().update(data).digest()
const fail = msg => { throw new Error(msg) }
function check(value, msg) { if (!value) fail(msg) }
function stats() { return { raw: 0, gzip: 0, brotli: 0, reference: 0 } }
const methods = Object.keys(stats())

function decode(method, data, length) {
  check(method < 3, 'Unknown compression method')
  const options = { maxOutputLength: length || 1 }
  const raw = method === 0 ? data : method === 1 ? gunzipSync(data, options) : brotliDecompressSync(data, options)
  check(raw.length === length, 'Decoded size mismatch')
  return raw
}

function compress(raw, mode) {
  let payload = raw, method = 0
  for (const level of mode === 'dense' ? [1, 5, 9] : [mode === 'fast' ? 1 : 5]) {
    const gz = gzipSync(raw, { level })
    if (gz.length < payload.length) { method = 1; payload = gz }
  }
  for (const quality of mode === 'fast' ? [] : mode === 'dense' ? [4, 9] : [4]) {
    const br = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: quality } })
    if (br.length < payload.length) { method = 2; payload = br }
  }
  return { payload, method }
}

// The window is indexed by the original block number modulo 64.
// References can only point to bytes already reconstructed by the decoder.
function encode(size, take, emit, mode) {
  check(profiles.includes(mode), 'Expected fast, balanced or dense')
  const original = hash(), encoded = hash(), counts = stats()
  const put = part => { encoded.update(part); emit(part) }
  const header = Buffer.alloc(12)
  header.write('FLX2')
  header.writeBigUInt64BE(BigInt(size), 4)
  put(header)
  const ring = [], index = new Map()
  for (let offset = 0, block = 0; offset < size; offset += BLOCK, block++) {
    const raw = take(Math.min(BLOCK, size - offset))
    original.update(raw)
    const key = digest(raw).toString('hex')
    const match = index.get(key)
    const slot = block % SLOTS
    const { method, payload } = match !== undefined && raw.equals(ring[match].raw)
      ? { method: 3, payload: Buffer.from([match]) } : compress(raw, mode)
    const prev = ring[slot]
    if (prev && index.get(prev.key) === slot) index.delete(prev.key)
    ring[slot] = { key, raw }
    index.set(key, slot)
    const meta = Buffer.alloc(5)
    meta[0] = method
    meta.writeUInt32BE(payload.length, 1)
    put(meta)
    put(payload)
    counts[methods[method]]++
  }
  const sum = original.digest()
  emit(encoded.digest())
  emit(sum)
  return { format: 'FLX2', profile: mode, originalBytes: size, sha256: sum.toString('hex'), blocks: counts }
}

function extract(size, take, emit, limit) {
  check(Number.isSafeInteger(limit) && limit >= 0, 'Invalid output limit')
  check(size >= 73, 'Archive truncated')
  const encoded = hash(), original = hash(), counts = stats()
  let used = 0
  function get(n) {
    check(n <= size - used - 64, 'Truncated payload')
    const part = take(n)
    used += n
    encoded.update(part)
    return part
  }
  const format = get(4).toString('latin1')
  let length
  if (format === 'FLX1') {
    const meta = get(5)
    length = meta.readUInt32BE(1)
    check(size <= LEGACY_MAX + 73 && length <= LEGACY_MAX && length <= limit, 'Legacy archive exceeds size limit')
    const raw = decode(meta[0], get(size - 73), length)
    counts[methods[meta[0]]]++
    original.update(raw)
    emit(raw)
  } else {
    check(format === 'FLX2', 'Unknown archive format')
    const big = get(8).readBigUInt64BE()
    check(big <= BigInt(limit), 'Extraction exceeds limit. Set --max-bytes for trusted large files.')
    length = Number(big)
    const ring = []
    for (let offset = 0, block = 0; offset < length; offset += BLOCK, block++) {
      const expected = Math.min(BLOCK, length - offset)
      const meta = get(5), method = meta[0], n = meta.readUInt32BE(1)
      check(n > 0 && n <= expected && method <= 3, 'Invalid block header')
      const data = get(n)
      let raw
      if (method === 3) {
        check(n === 1 && ring[data[0]]?.length === expected, 'Invalid block reference')
        raw = ring[data[0]]
      } else {
        raw = decode(method, data, expected)
      }
      ring[block % SLOTS] = raw
      original.update(raw)
      emit(raw)
      counts[methods[method]]++
    }
  }
  check(used === size - 64, 'Unexpected trailing data')
  const sum = original.digest()
  check(encoded.digest().equals(take(32)), 'Archive SHA-256 mismatch')
  check(sum.equals(take(32)), 'Content SHA-256 mismatch')
  return { format, originalBytes: length, sha256: sum.toString('hex'), blocks: counts }
}

function memory(data, fn) {
  check(Buffer.isBuffer(data), 'Expected a Buffer')
  let pos = 0
  const parts = []
  fn(n => {
    check(pos + n <= data.length, 'Truncated input')
    const part = data.subarray(pos, pos + n)
    pos += n
    return part
  }, part => parts.push(part))
  return Buffer.concat(parts)
}

export function pack(data, mode = 'balanced') {
  check(data.length <= LEGACY_MAX, 'Use file mode for large input')
  return memory(data, (take, emit) => encode(data.length, take, emit, mode))
}
export function unpack(data) {
  return memory(data, (take, emit) => extract(data.length, take, emit, LEGACY_MAX))
}

function readExact(fd, n) {
  const b = Buffer.allocUnsafe(n)
  let pos = 0
  while (pos < n) {
    const count = fs.readSync(fd, b, pos, n - pos)
    check(count > 0, 'Input changed or truncated')
    pos += count
  }
  return b
}

function writeAll(fd, b) {
  let pos = 0
  while (pos < b.length) {
    const n = fs.writeSync(fd, b, pos, b.length - pos)
    check(n > 0, 'Short output write')
    pos += n
  }
}

// Never expose partial decoded data at the destination path. A hard link
// publishes a verified file without replacing a concurrent writer's file.
export function processFile(action, source, destination, options = {}) {
  check(['pack', 'unpack', 'verify'].includes(action), 'Unknown action')
  const verify = action === 'verify'
  check(verify ? destination == null : !!destination, 'Unexpected output path')
  if (!verify) check(!fs.lstatSync(destination, { throwIfNoEntry: false }), 'Output already exists')
  check(fs.statSync(source).isFile(), 'Expected a regular file')
  const started = performance.now()
  const input = fs.openSync(source, 'r')
  let staging, output
  try {
    const cancelPoint = () => {
      if (options.signal?.aborted || (options.cancelFlag && Atomics.load(options.cancelFlag, 0))) fail('Operation cancelled')
    }
    cancelPoint()
    const before = fs.fstatSync(input, { bigint: true })
    check(before.isFile() && before.size <= BigInt(Number.MAX_SAFE_INTEGER), 'Invalid file size')
    const size = Number(before.size)
    if (!verify) {
      const temp = join(dirname(destination), '.fluxpack-' + randomBytes(16).toString('hex') + '.part')
      output = fs.openSync(temp, 'wx', 0o600)
      staging = temp
    }
    let consumed = 0, last = -Infinity
    const take = n => {
      cancelPoint()
      const b = readExact(input, n)
      consumed += n
      if (options.onProgress && (performance.now() - last >= 100 || consumed === size)) {
        last = performance.now()
        options.onProgress({ phase: action, inputBytes: consumed, totalBytes: size })
        cancelPoint()
      }
      return b
    }
    let written = 0
    const emit = part => {
      if (!verify) writeAll(output, part)
      written += part.length
    }
    const summary = action === 'pack'
      ? encode(size, take, emit, options.profile ?? 'balanced')
      : extract(size, take, emit, options.maxBytes ?? DEFAULT_LIMIT)
    cancelPoint()
    if (!verify) {
      fs.fsyncSync(output)
      fs.closeSync(output)
      output = undefined
      if (action === 'pack') {
        const proof = processFile('verify', staging, undefined, {
          maxBytes: size, onProgress: options.onProgress,
          signal: options.signal, cancelFlag: options.cancelFlag
        })
        check(proof.sha256 === summary.sha256 && proof.originalBytes === size, 'Read-back failed')
      }
    }
    const after = fs.fstatSync(input, { bigint: true })
    check(before.size === after.size && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs, 'Input changed during processing')
    cancelPoint()
    if (!verify) {
      fs.linkSync(staging, destination)
    }
    const archiveBytes = action === 'pack' ? written : size
    const seconds = (performance.now() - started) / 1000
    return { action, version: VERSION, verified: true, ...summary, archiveBytes,
      savedPercent: summary.originalBytes ? +(100 * (1 - archiveBytes / summary.originalBytes)).toFixed(4) : null,
      seconds: +seconds.toFixed(5), originalMiBPerSecond: +(summary.originalBytes / 1048576 / seconds).toFixed(2) }
  } finally {
    try { if (output !== undefined) fs.closeSync(output) }
    finally {
      try { if (staging) fs.unlinkSync(staging) }
      finally { fs.closeSync(input) }
    }
  }
}

// One worker per file job keeps the caller's event loop responsive. Cancellation
// is cooperative so the worker can remove its private staging file before exit.
export async function processFileAsync(action, source, destination, options = {}) {
  const { signal, onProgress, profile, maxBytes } = options
  if (signal?.aborted) fail('Operation cancelled')
  check(typeof source === 'string' && (destination == null || typeof destination === 'string'), 'Expected file paths')
  const cancelFlag = new Int32Array(new SharedArrayBuffer(4))
  const stop = () => Atomics.store(cancelFlag, 0, 1)
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { module: 'fluxpack-local-v1', action, source, destination, profile, maxBytes, cancelFlag }
  })
  signal?.addEventListener('abort', stop, { once: true })
  try {
    return await new Promise((resolve, reject) => {
      let result, failure
      worker.on('message', msg => {
        if (msg.progress && !failure) {
          try { onProgress?.(msg.progress) } catch (e) { failure = e; stop() }
        }
        if (msg.result) result = msg.result
      })
      worker.once('error', e => { failure ??= e })
      worker.once('exit', code => {
        if (failure) reject(failure)
        else if (code !== 0 || !result) reject(new Error('File worker stopped'))
        else resolve(result)
      })
    })
  } finally { signal?.removeEventListener('abort', stop) }
}

const help = `FluxPack Core ${VERSION} • Local file archives
  node fluxpack.mjs pack INPUT OUTPUT [fast|balanced|dense]
  node fluxpack.mjs verify ARCHIVE [--max-bytes N]
  node fluxpack.mjs unpack ARCHIVE OUTPUT [--max-bytes N]
  node fluxpack.mjs selftest
  node fluxpack.mjs --version
Append --progress to a file command to see progress on stderr.
Default extraction/verification limit: 8589934592 bytes. Never overwrites output.`

export function selfTest() {
  const a = randomBytes(BLOCK)
  const raw = Buffer.concat([a, Buffer.alloc(BLOCK, 65), a, Buffer.from('FluxPack')])
  const stored = pack(raw)
  check(unpack(stored).equals(raw), 'Round trip failed')
  stored[stored.length - 1] ^= 1
  let rejected = false
  try { unpack(stored) } catch { rejected = true }
  check(rejected, 'Corruption test failed')
  return { ok: true, format: 'FLX2', bytes: raw.length, corruptRejected: true }
}

async function main(args) {
  if (!args.length || args[0] === '--help') return console.log(help)
  if (args[0] === '--version') return console.log(VERSION)
  const progress = args.at(-1) === '--progress'
  if (progress) args.pop()
  const [action, source, ...rest] = args
  if (action === 'selftest' && args.length === 1) return console.log(JSON.stringify(selfTest()))
  if (!source || !['pack','verify','unpack'].includes(action)) fail(help)
  const destination = action === 'verify' ? undefined : rest.shift()
  if (action !== 'verify' && !destination) fail(help)
  const options = {}
  if (action === 'pack') {
    if (rest.length > 1) fail(help)
    options.profile = rest[0]
  } else if (rest.length) {
    if (rest.length !== 2 || rest[0] !== '--max-bytes' || !/^\d+$/.test(rest[1])) fail(help)
    options.maxBytes = Number(rest[1])
  }
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  options.signal = controller.signal
  if (progress) options.onProgress = p => console.error(p.phase, Math.floor(100*p.inputBytes/p.totalBytes)+'%')
  try {
    console.log(JSON.stringify(await processFileAsync(action, source, destination, options), null, 2))
  } finally {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
  }
}

if (parentPort && workerData?.module === 'fluxpack-local-v1') {
  const { action, source, destination, profile, maxBytes, cancelFlag } = workerData
  const result = processFile(action, source, destination, {
    profile, maxBytes, cancelFlag, onProgress: progress => parentPort.postMessage({ progress })
  })
  parentPort.postMessage({ result })
} else if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await main(process.argv.slice(2)) }
  catch (e) { console.error('FluxPack:', e.message); process.exitCode = 1 }
}
