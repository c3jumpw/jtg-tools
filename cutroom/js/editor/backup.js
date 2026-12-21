// Editor backup files (.cutroomvideo): the project plus the media files it uses,
// in one file that can be opened in any browser or on another computer.
// Layout: "CUTROOMV1\n", 8-byte header length, JSON header, then the files back
// to back. Files are read back as slices, so big backups never load into memory.
const MAGIC = 'CUTROOMV1\n';
export const BACKUP_EXT = '.cutroomvideo';

/** @param files Array<{ id, file }> */
export function makeBackup(project, files) {
  let offset = 0;
  const entries = files.map(({ id, file }) => {
    const e = { id, name: file.name || id, type: file.type || '', size: file.size, offset };
    offset += file.size;
    return e;
  });
  const header = new TextEncoder().encode(JSON.stringify({
    app: 'CutRoom', kind: 'video-project', version: 1, savedAt: Date.now(), project, files: entries,
  }));
  const len = new Uint8Array(8);
  new DataView(len.buffer).setBigUint64(0, BigInt(header.length));
  return new Blob([MAGIC, len, header, ...files.map(f => f.file)], { type: 'application/octet-stream' });
}

export function isBackup(file) {
  return !!file && file.name?.toLowerCase().endsWith(BACKUP_EXT);
}

/** @returns { project, files: Map<id, File>, savedAt } */
export async function readBackup(file) {
  const head = new Uint8Array(await file.slice(0, MAGIC.length + 8).arrayBuffer());
  if (new TextDecoder().decode(head.subarray(0, MAGIC.length)) !== MAGIC) throw new Error('That isn’t a CutRoom video backup.');
  const len = Number(new DataView(head.buffer).getBigUint64(MAGIC.length));
  const start = MAGIC.length + 8;
  if (!len || start + len > file.size) throw new Error('This backup file is damaged or incomplete.');
  let header;
  try { header = JSON.parse(await file.slice(start, start + len).text()); } catch { throw new Error('This backup file is damaged.'); }
  if (header?.kind !== 'video-project' || !header.project) throw new Error('That isn’t a CutRoom video backup.');
  const base = start + len;
  const files = new Map();
  for (const e of header.files || []) {
    if (base + e.offset + e.size > file.size) throw new Error('This backup file is incomplete (it may not have finished saving).');
    files.set(e.id, new File([file.slice(base + e.offset, base + e.offset + e.size)], e.name, { type: e.type }));
  }
  return { project: header.project, files, savedAt: header.savedAt };
}
