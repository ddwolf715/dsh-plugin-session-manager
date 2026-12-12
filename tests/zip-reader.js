import { createHash } from 'node:crypto'
import { crc32, inflateRawSync } from 'node:zlib'

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) === 1 ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1)
    table[index] = value >>> 0
  }
  return table
})()

function crc32Byte(crc, byte) {
  return (CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)) >>> 0
}

function createKeys(password) {
  let key0 = 0x12345678
  let key1 = 0x23456789
  let key2 = 0x34567890
  const update = byte => {
    key0 = crc32Byte(key0, byte)
    key1 = (Math.imul((key1 + (key0 & 0xff)) >>> 0, 0x08088405) + 1) >>> 0
    key2 = crc32Byte(key2, (key1 >>> 24) & 0xff)
  }
  for (const byte of Buffer.from(password, 'utf8')) update(byte)
  return {
    update,
    decryptByte() {
      const temp = (key2 | 2) & 0xffff
      return ((temp * (temp ^ 1)) >>> 8) & 0xff
    },
  }
}

function decryptZipCrypto(data, password, expectedCrc) {
  const keys = createKeys(password)
  const plain = Buffer.alloc(data.length)
  for (let index = 0; index < data.length; index += 1) {
    plain[index] = data[index] ^ keys.decryptByte()
    keys.update(plain[index])
  }
  if (plain.length < 12) throw new Error('encrypted entry is too short')
  const checkByte = plain[11]
  if (checkByte !== ((expectedCrc >>> 24) & 0xff)) throw new Error('zip password is incorrect')
  return plain.subarray(12)
}

/**
 * Read a ZIP32 archive written by the export writer.
 * @param {Buffer} buffer - archive bytes.
 * @param {{password?: string}} [options] - optional ZipCrypto password.
 * @returns {{entries: Array<{name: string, flags: number, method: number, crc: number, compressedSize: number, uncompressedSize: number, data: Buffer}>}} parsed entries.
 */
export function readZip(buffer, options = {}) {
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
    const externalAttributes = buffer.readUInt32LE(cursor + 38)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8')
    if (buffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) throw new Error(`bad local entry for ${name}`)
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const raw = buffer.subarray(dataStart, dataStart + compressedSize)
    let payload = raw
    if ((flags & 0x1) === 0x1) {
      if (typeof options.password !== 'string' || options.password === '') throw new Error(`entry is encrypted: ${name}`)
      payload = decryptZipCrypto(raw, options.password, checksum)
    }
    const data = method === 8 ? inflateRawSync(payload) : Buffer.from(payload)
    if (data.length !== uncompressedSize) throw new Error(`unexpected size for ${name}`)
    if ((crc32(data) >>> 0) !== checksum) throw new Error(`crc mismatch for ${name}`)
    entries.push({ name, flags, method, crc: checksum, compressedSize, uncompressedSize, externalAttributes, data })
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

/**
 * Compute a sha256 digest for assertions.
 * @param {Buffer} buffer - bytes.
 * @returns {string} hex digest.
 */
export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}
