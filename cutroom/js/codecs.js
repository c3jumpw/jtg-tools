// Optional codec add-ons, downloaded only when a file needs them.
// - Dolby Digital (AC-3 / E-AC-3): common in movie files; browsers can't decode it natively.
// - AAC encoder: for browsers without a built-in one (Firefox, some Linux builds).
import { canEncodeAudio } from 'mediabunny';

let ac3Promise = null;
let aacPromise = null;

export function ensureDolby() {
  if (!ac3Promise) {
    ac3Promise = import('../vendor/mediabunny-ac3.min.mjs')
      .then(m => { m.registerAc3Decoder(); m.registerAc3Encoder(); return true; })
      .catch(err => { console.warn('Dolby add-on failed to load', err); ac3Promise = null; return false; });
  }
  return ac3Promise;
}

export function ensureAacEncoder() {
  if (!aacPromise) {
    aacPromise = (async () => {
      if (await canEncodeAudio('aac').catch(() => false)) return true;
      const m = await import('../vendor/mediabunny-aac-encoder.min.mjs');
      m.registerAacEncoder();
      return true;
    })().catch(err => { console.warn('AAC add-on failed to load', err); aacPromise = null; return false; });
  }
  return aacPromise;
}

export const DOLBY = new Set(['ac3', 'eac3']);
/** Audio that plays in browsers and on social platforms without conversion. */
export const WEB_FRIENDLY_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis']);
/** Audio we can't decode in the browser at all; it can only be copied as-is. */
export const UNDECODABLE_AUDIO = new Set(['dts', 'truehd']);

export function audioLabel(codec) {
  return ({
    ac3: 'Dolby Digital', eac3: 'Dolby Digital Plus', dts: 'DTS', truehd: 'Dolby TrueHD',
    aac: 'AAC', mp3: 'MP3', opus: 'Opus', vorbis: 'Vorbis', flac: 'FLAC',
  })[codec] || (codec?.startsWith('pcm') ? 'PCM (uncompressed)' : (codec || 'audio').toUpperCase());
}
