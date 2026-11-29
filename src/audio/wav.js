// WAV encode/decode and base64 helpers. Pure: works in the browser and in Node.

function toU8(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  throw new TypeError('expected Uint8Array or ArrayBuffer');
}

function writeAscii(view, offset, text) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

/** 16-bit PCM mono little-endian WAV with a standard 44-byte RIFF header. */
export function encodeWav(f32, rate = 16000) {
  const n = f32.length;
  const dataBytes = n * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  writeAscii(v, 0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  writeAscii(v, 8, 'WAVE');
  writeAscii(v, 12, 'fmt ');
  v.setUint32(16, 16, true); // fmt chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); // byte rate
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true); // bits per sample
  writeAscii(v, 36, 'data');
  v.setUint32(40, dataBytes, true);
  let off = 44;
  for (let i = 0; i < n; i++, off += 2) {
    let s = f32[i];
    if (!(s === s)) s = 0; // NaN guard
    s = Math.max(-1, Math.min(1, s));
    // Symmetric scale (decode divides by 32768), so the round-trip error is ≤ 1/32768.
    v.setInt16(off, Math.max(-32768, Math.min(32767, Math.round(s * 32768))), true);
  }
  return new Uint8Array(buf);
}

/** Decode PCM (8/16/24/32-bit int) or 32/64-bit float WAV; multi-channel is averaged to mono. */
export function decodeWav(bytes) {
  const u8 = toU8(bytes);
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const tag = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (u8.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV file');
  let fmt = null;
  let dataOff = -1;
  let dataLen = 0;
  let o = 12;
  while (o + 8 <= u8.length) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      let format = v.getUint16(body, true);
      if (format === 0xfffe && size >= 26) format = v.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE
      fmt = {
        format,
        channels: v.getUint16(body + 2, true),
        rate: v.getUint32(body + 4, true),
        bits: v.getUint16(body + 14, true),
      };
    } else if (id === 'data') {
      dataOff = body;
      dataLen = Math.min(size, u8.length - body); // tolerate streamed/truncated sizes
      break;
    }
    o = body + size + (size & 1);
  }
  if (!fmt) throw new Error('WAV has no fmt chunk');
  if (dataOff < 0) throw new Error('WAV has no data chunk');
  const { format, channels, rate, bits } = fmt;
  const bps = bits / 8;
  const frameBytes = bps * channels;
  const frames = Math.floor(dataLen / frameBytes);
  let read;
  if (format === 1) {
    if (bits === 16) read = (p) => v.getInt16(p, true) / 32768;
    else if (bits === 8) read = (p) => (v.getUint8(p) - 128) / 128;
    else if (bits === 24) read = (p) => ((v.getUint8(p) | (v.getUint8(p + 1) << 8) | (v.getInt8(p + 2) << 16))) / 8388608;
    else if (bits === 32) read = (p) => v.getInt32(p, true) / 2147483648;
  } else if (format === 3) {
    if (bits === 32) read = (p) => v.getFloat32(p, true);
    else if (bits === 64) read = (p) => v.getFloat64(p, true);
  }
  if (!read) throw new Error(`unsupported WAV format ${format}/${bits}-bit`);
  const pcm = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const base = dataOff + i * frameBytes;
    let sum = 0;
    for (let c = 0; c < channels; c++) sum += read(base + c * bps);
    pcm[i] = sum / channels;
  }
  return { pcm, rate };
}

/** Bytes → base64. Uses Buffer in Node, chunked btoa in the browser. */
export function toBase64(bytes) {
  const u8 = toU8(bytes);
  if (globalThis.Buffer) return globalThis.Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < u8.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

/** base64 (optionally a data: URL) → bytes. */
export function fromBase64(str) {
  let s = String(str || '');
  const comma = s.indexOf(',');
  if (s.startsWith('data:') && comma >= 0) s = s.slice(comma + 1);
  s = s.replace(/\s+/g, '');
  if (globalThis.Buffer) {
    const b = globalThis.Buffer.from(s, 'base64');
    return new Uint8Array(b.buffer, b.byteOffset, b.byteLength).slice();
  }
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
