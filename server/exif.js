// Reads the few facts we show as proof on an uploaded photo: when the camera says it was taken,
// and which camera took it. Input is the raw EXIF block that sharp hands back in metadata().exif.
// Anything unreadable just comes back empty; a photo with no data is a normal case (screenshots).

const IFD0_TAGS = { 0x010f: 'make', 0x0110: 'model', 0x0131: 'software' };
const EXIF_TAGS = { 0x9003: 'original', 0x9004: 'digitized' };
const EXIF_POINTER = 0x8769;

function parseExif(buf) {
  const out = {};
  if (!Buffer.isBuffer(buf) || buf.length < 12) return out;
  const o = buf.toString('latin1', 0, 4) === 'Exif' ? 6 : 0; // JPEG blocks start with "Exif\0\0"
  const order = buf.toString('latin1', o, o + 2);
  if (order !== 'II' && order !== 'MM') return out;
  const le = order === 'II';
  const u16 = (p) => (le ? buf.readUInt16LE(p) : buf.readUInt16BE(p));
  const u32 = (p) => (le ? buf.readUInt32LE(p) : buf.readUInt32BE(p));
  const readIfd = (offset, wanted, follow) => {
    const start = o + offset;
    if (start + 2 > buf.length) return;
    const n = u16(start);
    for (let i = 0; i < n; i++) {
      const e = start + 2 + i * 12;
      if (e + 12 > buf.length) return;
      const tag = u16(e); const type = u16(e + 2); const count = u32(e + 4);
      if (type === 2 && wanted[tag]) {
        const p = count <= 4 ? e + 8 : o + u32(e + 8);
        if (count > 0 && count < 200 && p + count <= buf.length) out[wanted[tag]] = buf.toString('latin1', p, p + count).replace(/\0[\s\S]*$/, '').trim();
      } else if (follow && tag === EXIF_POINTER) {
        readIfd(u32(e + 8), EXIF_TAGS, false);
      }
    }
  };
  try { readIfd(u32(o + 4), IFD0_TAGS, true); } catch { /* damaged data: keep what we have */ }
  return out;
}

// "2026:12:29 14:14:05" -> "2026-12-29 14:14" (the phone's own clock, no time zone). Null if it isn't a real date.
function cleanDate(s) {
  const m = /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2})/.exec(s || '');
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (y < 2000 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
}

/** Returns { takenAt: 'YYYY-MM-DD HH:MM' | null, camera: string } */
function photoInfo(exifBuf) {
  const x = parseExif(exifBuf);
  const make = (x.make || '').replace(/[^\x20-\x7e]/g, '').trim();
  const model = (x.model || '').replace(/[^\x20-\x7e]/g, '').trim();
  const camera = (model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`).trim().slice(0, 60);
  return { takenAt: cleanDate(x.original) || cleanDate(x.digitized), camera };
}

module.exports = { parseExif, photoInfo };
