// YouTube planning mode: plays a public video in YouTube's own embedded player
// so clips can be marked by time. Nothing is downloaded from YouTube.
// When the owner has turned off embedding, clips are marked "off-site": the
// video plays on youtube.com and times are pasted or typed into CutRoom.
import { parseTime } from './util.js';

let apiPromise = null;

export function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiPromise ??= new Promise((resolve, reject) => {
    const timer = setTimeout(() => { apiPromise = null; reject(new Error('The YouTube player took too long to load. Check your connection or ad blocker.')); }, 20000);
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { clearTimeout(timer); prev?.(); resolve(window.YT); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { clearTimeout(timer); apiPromise = null; reject(new Error('Couldn’t load the YouTube player. Check your connection or ad blocker.')); };
    document.head.append(s);
  });
  return apiPromise;
}

/** Returns { id, url } for YouTube watch/short/live/embed/youtu.be links, else null. */
export function parseYouTubeUrl(text) {
  let u;
  try { u = new URL(String(text).trim()); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else {
      const m = u.pathname.match(/^\/(shorts|live|embed|v)\/([\w-]+)/);
      if (m) id = m[2];
    }
  }
  if (!id || !/^[\w-]{6,20}$/.test(id)) return null;
  return { id, url: `https://www.youtube.com/watch?v=${id}` };
}

export const youtubeLink = (id, t = 0) => `https://youtu.be/${id}${t >= 1 ? `?t=${Math.floor(t)}` : ''}`;
export const youtubeWatchUrl = (id, t = 0) => `https://www.youtube.com/watch?v=${id}${t >= 1 ? `&t=${Math.floor(t)}s` : ''}`;
export const youtubeStudioUrl = id => `https://studio.youtube.com/video/${id}/edit`;

/** Player error codes that mean "plays on YouTube, just not inside other sites". */
export const EMBED_BLOCKED = new Set([5, 101, 150, 153]);

/**
 * Reads a time from what someone pastes or types: "12:34", "1:02:03.5", "754",
 * or a YouTube link with a time in it (t=754, t=12m34s, start=754, #t=…).
 * Returns seconds, or null.
 */
export function parseYouTubeTime(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t) || /youtu\.?be/i.test(t)) {
    let u;
    try { u = new URL(t); } catch { return null; }
    const raw = u.searchParams.get('t') ?? u.searchParams.get('start')
      ?? new URLSearchParams(u.hash.replace(/^#/, '')).get('t');
    if (raw == null) return null;
    return parseClock(raw);
  }
  return parseClock(t);
}

function parseClock(raw) {
  const v = String(raw).trim().toLowerCase();
  const hms = v.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/);
  if (hms && v && /[hms]/.test(v)) return (Number(hms[1] || 0) * 3600) + (Number(hms[2] || 0) * 60) + Number(hms[3] || 0);
  return parseTime(v);
}

const ERRORS = {
  2: 'That YouTube link isn’t valid.',
  5: 'This video can’t play in the embedded player.',
  100: 'That video was not found, or it’s private.',
  101: 'The owner doesn’t allow this video to be played outside YouTube.',
  150: 'The owner doesn’t allow this video to be played outside YouTube.',
  153: 'YouTube refused to play this video here.',
};

/** Creates the embedded player inside `host`. Resolves with { player, duration, title }. */
export async function createYouTubePlayer(host, id, handlers = {}) {
  const YT = await loadYouTubeApi();
  const div = document.createElement('div');
  host.replaceChildren(div);
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = code => {
      const err = new Error(ERRORS[code] || 'YouTube couldn’t play this video.');
      err.code = code;
      if (!settled) { settled = true; reject(err); } else handlers.onError?.(err);
    };
    const player = new YT.Player(div, {
      videoId: id,
      width: '100%',
      height: '100%',
      playerVars: { rel: 0, playsinline: 1, disablekb: 1, origin: location.origin },
      events: {
        onReady: async () => {
          // Duration can be 0 for a moment after the player is ready.
          let duration = player.getDuration();
          for (let i = 0; i < 30 && !(duration > 0); i++) {
            await new Promise(r => setTimeout(r, 100));
            duration = player.getDuration();
          }
          if (!(duration > 0)) {
            player.mute(); player.playVideo();
            for (let i = 0; i < 50 && !(duration > 0); i++) {
              await new Promise(r => setTimeout(r, 100));
              duration = player.getDuration();
            }
            player.pauseVideo(); player.seekTo(0, true); player.unMute();
          }
          if (!(duration > 0)) return fail(5);
          settled = true;
          resolve({ player, duration, title: player.getVideoData?.().title || 'YouTube video' });
        },
        onStateChange: e => handlers.onState?.(e.data),
        onError: e => fail(e.data),
      },
    });
  });
}
