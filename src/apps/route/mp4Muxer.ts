export interface Mp4Sample {
  data: Uint8Array;
  isKey: boolean;
}

export interface BuildAvcMp4Options {
  width: number;
  height: number;
  fps: number;
  avcC: Uint8Array;
  samples: Mp4Sample[];
}

function asciiBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function u16(val: number): Uint8Array {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, val >>> 0, false);
  return out;
}

function u32(val: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, val >>> 0, false);
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const bodyLen = payload.reduce((sum, p) => sum + p.byteLength, 0);
  return concatBytes([u32(8 + bodyLen), asciiBytes(type), ...payload]);
}

function fullBox(type: string, version: number, flags: number, ...payload: Uint8Array[]): Uint8Array {
  const vf = new Uint8Array([
    version & 0xff,
    (flags >>> 16) & 0xff,
    (flags >>> 8) & 0xff,
    flags & 0xff,
  ]);
  return box(type, vf, ...payload);
}

function unityMatrix(): Uint8Array {
  return concatBytes([
    u32(0x00010000), u32(0), u32(0),
    u32(0), u32(0x00010000), u32(0),
    u32(0), u32(0), u32(0x40000000),
  ]);
}

/**
 * Builds a standard non-fragmented fast-start ISO-BMFF MP4 (ftyp -> moov -> mdat)
 * with constant frame rate timestamps so Android/Samsung Gallery, iOS Photos, and
 * Instagram report the exact duration and play back smoothly without VFR stutter.
 */
export function buildAvcMp4Bytes(options: BuildAvcMp4Options): Uint8Array {
  const { width, height, fps, avcC, samples } = options;
  if (samples.length === 0) {
    throw new Error('Cannot mux an MP4 with zero video samples.');
  }

  const movieTimescale = 1000;
  const movieDurationMs = Math.max(1, Math.round((samples.length / fps) * movieTimescale));
  const mediaTimescale = 90000;
  const sampleDelta = Math.max(1, Math.round(mediaTimescale / fps));
  const mediaDuration = samples.length * sampleDelta;

  const ftyp = box(
    'ftyp',
    asciiBytes('isom'),
    u32(0x200),
    asciiBytes('isom'),
    asciiBytes('iso2'),
    asciiBytes('avc1'),
    asciiBytes('mp41')
  );

  const mvhd = fullBox(
    'mvhd',
    0,
    0,
    u32(0), // creation_time
    u32(0), // modification_time
    u32(movieTimescale),
    u32(movieDurationMs),
    u32(0x00010000), // rate = 1.0
    u16(0x0100), // volume = 1.0
    new Uint8Array(10), // reserved
    unityMatrix(),
    new Uint8Array(24), // pre_defined
    u32(2) // next_track_ID
  );

  const tkhd = fullBox(
    'tkhd',
    0,
    0x000003, // track_enabled | track_in_movie
    u32(0), // creation_time
    u32(0), // modification_time
    u32(1), // track_ID
    u32(0), // reserved
    u32(movieDurationMs),
    new Uint8Array(8), // reserved
    u16(0), // layer
    u16(0), // alternate_group
    u16(0), // volume (0 for video)
    u16(0), // reserved
    unityMatrix(),
    u32((width & 0xffff) << 16), // 16.16 fixed-point width
    u32((height & 0xffff) << 16) // 16.16 fixed-point height
  );

  const mdhd = fullBox(
    'mdhd',
    0,
    0,
    u32(0), // creation_time
    u32(0), // modification_time
    u32(mediaTimescale),
    u32(mediaDuration),
    u16(0x55c4), // 'und'
    u16(0) // pre_defined
  );

  const hdlr = fullBox(
    'hdlr',
    0,
    0,
    u32(0), // pre_defined
    asciiBytes('vide'),
    new Uint8Array(12), // reserved
    asciiBytes('VideoHandler\0')
  );

  const vmhd = fullBox(
    'vmhd',
    0,
    1,
    u16(0), // graphicsmode
    new Uint8Array(6) // opcolor
  );

  const urlBox = fullBox('url ', 0, 1);
  const dref = fullBox('dref', 0, 0, u32(1), urlBox);
  const dinf = box('dinf', dref);

  const avcCBox = box('avcC', avcC);
  const avc1 = box(
    'avc1',
    new Uint8Array(6), // reserved
    u16(1), // data_reference_index
    u16(0), // pre_defined
    u16(0), // reserved
    new Uint8Array(12), // pre_defined
    u16(width),
    u16(height),
    u32(0x00480000), // horizresolution = 72 dpi
    u32(0x00480000), // vertresolution = 72 dpi
    u32(0), // reserved
    u16(1), // frame_count
    new Uint8Array(32), // compressorname
    u16(0x0018), // depth = 24
    u16(0xffff), // pre_defined = -1
    avcCBox
  );

  const stsd = fullBox('stsd', 0, 0, u32(1), avc1);
  const stts = fullBox('stts', 0, 0, u32(1), u32(samples.length), u32(sampleDelta));

  const keyIndices: number[] = [];
  for (let i = 0; i < samples.length; i++) {
    if (samples[i].isKey) keyIndices.push(i + 1);
  }
  if (keyIndices.length === 0) keyIndices.push(1);
  const stssPayload = new Uint8Array(4 + keyIndices.length * 4);
  const stssView = new DataView(stssPayload.buffer);
  stssView.setUint32(0, keyIndices.length, false);
  for (let i = 0; i < keyIndices.length; i++) {
    stssView.setUint32(4 + i * 4, keyIndices[i], false);
  }
  const stss = fullBox('stss', 0, 0, stssPayload);

  // One sample per chunk for exact, simple seeking
  const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1));

  const stszPayload = new Uint8Array(8 + samples.length * 4);
  const stszView = new DataView(stszPayload.buffer);
  stszView.setUint32(0, 0, false); // variable sample size
  stszView.setUint32(4, samples.length, false);
  for (let i = 0; i < samples.length; i++) {
    stszView.setUint32(8 + i * 4, samples[i].data.byteLength, false);
  }
  const stsz = fullBox('stsz', 0, 0, stszPayload);

  // Build stco with placeholder offsets first so moov byte length is exact (Pass 1)
  const buildMoov = (offsets: Uint32Array) => {
    const stcoPayload = new Uint8Array(4 + offsets.length * 4);
    const stcoView = new DataView(stcoPayload.buffer);
    stcoView.setUint32(0, offsets.length, false);
    for (let i = 0; i < offsets.length; i++) {
      stcoView.setUint32(4 + i * 4, offsets[i], false);
    }
    const stco = fullBox('stco', 0, 0, stcoPayload);
    const stbl = box('stbl', stsd, stts, stss, stsc, stsz, stco);
    const minf = box('minf', vmhd, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    const trak = box('trak', tkhd, mdia);
    return box('moov', mvhd, trak);
  };

  const placeholderOffsets = new Uint32Array(samples.length);
  const moovPass1 = buildMoov(placeholderOffsets);
  const mdatPayloadOffset = ftyp.byteLength + moovPass1.byteLength + 8;

  // Compute exact byte offsets into mdat (Pass 2)
  const finalOffsets = new Uint32Array(samples.length);
  let cursor = mdatPayloadOffset;
  let totalSampleBytes = 0;
  for (let i = 0; i < samples.length; i++) {
    finalOffsets[i] = cursor;
    cursor += samples[i].data.byteLength;
    totalSampleBytes += samples[i].data.byteLength;
  }
  const moov = buildMoov(finalOffsets);

  // Combine ftyp + moov + mdat
  const totalBytes = ftyp.byteLength + moov.byteLength + 8 + totalSampleBytes;
  const out = new Uint8Array(totalBytes);
  let writePtr = 0;
  out.set(ftyp, writePtr);
  writePtr += ftyp.byteLength;
  out.set(moov, writePtr);
  writePtr += moov.byteLength;

  out.set(u32(8 + totalSampleBytes), writePtr);
  writePtr += 4;
  out.set(asciiBytes('mdat'), writePtr);
  writePtr += 4;

  for (let i = 0; i < samples.length; i++) {
    out.set(samples[i].data, writePtr);
    writePtr += samples[i].data.byteLength;
  }

  return out;
}

export function buildAvcMp4(options: BuildAvcMp4Options): Blob {
  const bytes = buildAvcMp4Bytes(options);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'video/mp4' });
}
