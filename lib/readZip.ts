// Minimal ZIP reader for workflow imports. It walks the central directory (the
// authoritative index, so zips written with data descriptors work too), reads
// STORE and DEFLATE entries, and verifies every CRC-32. Limits keep a hostile
// archive from exhausting memory.
import { crc32 } from "./makeZip";

export interface ZipFileEntry {
  name: string;
  data: Uint8Array;
}

export const ZIP_LIMITS = {
  maxEntries: 500,
  maxEntryBytes: 200 * 1024 * 1024,
  maxTotalBytes: 500 * 1024 * 1024,
} as const;

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function findEndOfCentralDirectory(view: DataView): number {
  // The record is 22 bytes plus an optional comment of up to 65535 bytes.
  const lowest = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let offset = view.byteLength - 22; offset >= lowest; offset--) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) return offset;
  }
  throw new Error("not a valid zip file");
}

/** Reads every file entry; directories are skipped. Throws on corruption or limit violations. */
export async function readZip(buffer: ArrayBuffer): Promise<ZipFileEntry[]> {
  if (buffer.byteLength < 22) throw new Error("not a valid zip file");
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const decoder = new TextDecoder();

  const eocd = findEndOfCentralDirectory(view);
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  if (count > ZIP_LIMITS.maxEntries) throw new Error(`zip has too many files (limit ${ZIP_LIMITS.maxEntries})`);

  const entries: ZipFileEntry[] = [];
  let total = 0;

  for (let index = 0; index < count; index++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== CENTRAL_SIGNATURE) {
      throw new Error("zip directory is corrupt");
    }
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const crc = view.getUint32(offset + 16, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith("/")) continue;
    if (flags & 0x01) throw new Error("encrypted zips are not supported");
    if (size > ZIP_LIMITS.maxEntryBytes) throw new Error(`"${name}" is too large`);
    total += size;
    if (total > ZIP_LIMITS.maxTotalBytes) throw new Error("zip is too large");

    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) {
      throw new Error(`"${name}" has a corrupt header`);
    }
    const dataStart = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    if (dataStart + compressedSize > bytes.length) throw new Error(`"${name}" is truncated`);
    const raw = bytes.subarray(dataStart, dataStart + compressedSize);

    let data: Uint8Array;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = await inflateRaw(raw);
    else throw new Error(`"${name}" uses an unsupported compression method (${method})`);

    if (data.length !== size) throw new Error(`"${name}" has the wrong size`);
    if (crc32(data) !== crc) throw new Error(`"${name}" failed its checksum`);
    entries.push({ name, data });
  }

  return entries;
}
