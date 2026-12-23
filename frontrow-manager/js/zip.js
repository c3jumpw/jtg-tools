/* A ZIP file from a few files, stored as they are (pictures and PDFs are
 * already small). files: [{ name, bytes }]. */

const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i += 1) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

export function zip(files, when = new Date()) {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const parts = [];
  const index = [];
  let at = 0;
  const add = (list, b) => list.push(b);
  for (const f of files) {
    const name = new TextEncoder().encode(f.name);
    const head = (sign, extra) => {
      const v = new DataView(new ArrayBuffer(extra ? 46 : 30));
      let o = 0;
      const u16 = (n) => { v.setUint16(o, n, true); o += 2; };
      const u32 = (n) => { v.setUint32(o, n, true); o += 4; };
      u32(sign); if (extra) u16(20); u16(20); u16(0x0800); u16(0); u16(time); u16(date); u32(crc(f.bytes)); u32(f.bytes.length); u32(f.bytes.length); u16(name.length); u16(0);
      if (extra) { u16(0); u16(0); u16(0); u32(0); u32(at); }
      return new Uint8Array(v.buffer);
    };
    add(index, head(0x02014b50, true)); add(index, name);
    const local = head(0x04034b50, false);
    add(parts, local); add(parts, name); add(parts, f.bytes);
    at += local.length + name.length + f.bytes.length;
  }
  const size = index.reduce((n, b) => n + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
  const all = [...parts, ...index, new Uint8Array(end.buffer)];
  const out = new Uint8Array(at + size + 22);
  let o = 0;
  for (const b of all) { out.set(b, o); o += b.length; }
  return out;
}
