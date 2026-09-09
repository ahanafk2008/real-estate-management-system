/**
 * Minimal in-memory ZIP archive writer (stored / no compression).
 *
 * Used by the admin data export to package the per-table CSV files into a
 * single downloadable archive without adding a third-party dependency. The
 * archive is spec-compliant (local file headers + central directory + EOCD)
 * and readable by every mainstream unzip tool.
 */

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const LOCAL_FILE_HEADER = 0x04034b50;
const CENTRAL_DIRECTORY_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const ZIP_VERSION = 20; // 2.0 — the minimum version for "stored" entries
const METHOD_STORED = 0;

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let crc = i;
  for (let bit = 0; bit < 8; bit++) {
    // Unsigned shift (`>>>`): CRC state is a 32-bit value and bit 31 is often
    // set, so sign-extending `>>` would corrupt the polynomial math.
    crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  CRC_TABLE[i] = crc;
}

/** CRC-32 (IEEE 802.3, reflected polynomial 0xEDB88320) — required by ZIP. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return crc ^ 0xffffffff;
}

function writeUInt16LE(buffer: Uint8Array, offset: number, value: number): void {
  buffer[offset] = value & 0xff;
  buffer[offset + 1] = (value >> 8) & 0xff;
}

function writeUInt32LE(buffer: Uint8Array, offset: number, value: number): void {
  buffer[offset] = value & 0xff;
  buffer[offset + 1] = (value >> 8) & 0xff;
  buffer[offset + 2] = (value >> 16) & 0xff;
  buffer[offset + 3] = (value >> 24) & 0xff;
}

function encodeName(name: string): Uint8Array {
  // Filenames in the export are ASCII (lowercase table names + `.csv`), so a
  // plain byte copy is sufficient and keeps the archive byte-for-byte simple.
  const bytes = new Uint8Array(name.length);
  for (let i = 0; i < name.length; i++) bytes[i] = name.charCodeAt(i) & 0xff;
  return bytes;
}

function concatPieces(pieces: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const piece of pieces) total += piece.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const piece of pieces) {
    out.set(piece, offset);
    offset += piece.length;
  }
  return out;
}

/** Builds a ZIP archive containing the given entries (stored, uncompressed). */
export function buildZip(entries: readonly ZipEntry[]): Uint8Array {
  const localPieces: Uint8Array[] = [];
  const centralPieces: Uint8Array[] = [];
  let nextHeaderOffset = 0;

  for (const entry of entries) {
    const name = encodeName(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    // Local file header (30 bytes) + filename.
    const local = new Uint8Array(30 + name.length);
    writeUInt32LE(local, 0, LOCAL_FILE_HEADER);
    writeUInt16LE(local, 4, ZIP_VERSION); // version needed to extract
    writeUInt16LE(local, 6, 0); // general purpose flags
    writeUInt16LE(local, 8, METHOD_STORED);
    writeUInt16LE(local, 10, 0); // last-modified time
    writeUInt16LE(local, 12, 0); // last-modified date
    writeUInt32LE(local, 14, crc);
    writeUInt32LE(local, 18, size); // compressed size (stored == uncompressed)
    writeUInt32LE(local, 22, size); // uncompressed size
    writeUInt16LE(local, 26, name.length);
    writeUInt16LE(local, 28, 0); // extra field length
    local.set(name, 30);

    // Central directory header (46 bytes) + filename.
    const central = new Uint8Array(46 + name.length);
    writeUInt32LE(central, 0, CENTRAL_DIRECTORY_HEADER);
    writeUInt16LE(central, 4, ZIP_VERSION); // version made by
    writeUInt16LE(central, 6, ZIP_VERSION); // version needed to extract
    writeUInt16LE(central, 8, 0); // flags
    writeUInt16LE(central, 10, METHOD_STORED);
    writeUInt16LE(central, 12, 0); // time
    writeUInt16LE(central, 14, 0); // date
    writeUInt32LE(central, 16, crc);
    writeUInt32LE(central, 20, size);
    writeUInt32LE(central, 24, size);
    writeUInt16LE(central, 28, name.length);
    writeUInt16LE(central, 30, 0); // extra field length
    writeUInt16LE(central, 32, 0); // comment length
    writeUInt16LE(central, 34, 0); // disk number start
    writeUInt16LE(central, 36, 0); // internal file attributes
    writeUInt32LE(central, 38, 0); // external file attributes
    writeUInt32LE(central, 42, nextHeaderOffset);
    central.set(name, 46);

    localPieces.push(local, entry.data);
    centralPieces.push(central);
    nextHeaderOffset += local.length + size;
  }

  const centralDirectorySize = centralPieces.reduce((sum, piece) => sum + piece.length, 0);

  // End of central directory record (22 bytes).
  const end = new Uint8Array(22);
  writeUInt32LE(end, 0, END_OF_CENTRAL_DIRECTORY);
  writeUInt16LE(end, 4, 0); // disk number
  writeUInt16LE(end, 6, 0); // disk where the central directory starts
  writeUInt16LE(end, 8, entries.length); // entries on this disk
  writeUInt16LE(end, 10, entries.length); // total entries
  writeUInt32LE(end, 12, centralDirectorySize);
  writeUInt32LE(end, 16, nextHeaderOffset); // central directory offset
  writeUInt16LE(end, 20, 0); // comment length

  return concatPieces([...localPieces, ...centralPieces, end]);
}