import { crc32, inflateRawSync } from 'node:zlib'

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50

/**
 * Read a ZIP32 archive written by the export writer.
 * @param {Buffer} buffer - archive bytes.
 * @returns {{entries: Array<{name: string, flags: number, method: number, crc: number, compressedSize: number, uncompressedSize: number, data: Buffer}>}} parsed entries.
 */
export function readZip(buffer) {
  const eocd = findEocd(buffer)
  if (buffer.readUInt32LE(eocd) !== EOCD_SIGNATURE) throw new Error('missing end of central directory')
  const count = buffer.readUInt16LE(eocd + 10)
  const centralSize = buffer.readUInt32LE(eocd + 12)
  const centralOffset = buffer.readUInt32LE(eocd + 16)
  if (centralOffset + centralSize > buffer.length) throw new Error('central directory is out of range')

  const entries = []
  let cursor = centralOffset
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) throw new Error(`bad central entry at ${cursor}`)
    const flags = buffer.readUInt16LE(cursor + 8)
    const method = buffer.readUInt16LE(cursor + 10)
    const checksum = buffer.readUInt32LE(cursor + 16)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8')
    if (buffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) throw new Error(`bad local entry for ${name}`)
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize)
    const data = method === 8 ? inflateRawSync(compressed) : Buffer.from(compressed)
    if (data.length !== uncompressedSize) throw new Error(`unexpected size for ${name}`)
    if ((crc32(data) >>> 0) !== checksum) throw new Error(`crc mismatch for ${name}`)
    entries.push({ name, flags, method, crc: checksum, compressedSize, uncompressedSize, data })
    cursor += 46 + nameLength + extraLength + commentLength
  }
  return { entries }
}

/**
 * Locate the end-of-central-directory record.
 * @param {Buffer} buffer - archive bytes.
 * @returns {number} record offset.
 */
function findEocd(buffer) {
  const signature = Buffer.from([0x50, 0x4b, 0x05, 0x06])
  let index = buffer.lastIndexOf(signature)
  while (index !== -1) {
    if (index + 22 <= buffer.length) return index
    index = buffer.lastIndexOf(signature, index - 1)
  }
  throw new Error('end of central directory not found')
}
