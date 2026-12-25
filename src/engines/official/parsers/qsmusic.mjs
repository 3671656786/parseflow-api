/** 汽水音乐分享解析器（移植自官方 qsmusic_parser.py） */
import { Session } from '../http.mjs';
import { jsonAfter, cleanUrl, cleanUrl as cu } from '../html.mjs';

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';

function extractTrackId(url) {
  try {
    const p = new URL(decodeURIComponent(url || ''));
    for (const k of ['track_id', 'ugc_video_id']) {
      const v = p.searchParams.get(k);
      if (v) return v;
    }
    for (const prefix of ['/track/', '/video/']) {
      const idx = p.pathname.indexOf(prefix);
      if (idx >= 0) {
        const digits = p.pathname.slice(idx + prefix.length).replace(/\D/g, '');
        if (digits) return digits;
      }
    }
  } catch { /* ignore */ }
  return null;
}

function firstUrl(v) {
  if (typeof v === 'string' && v) return v;
  if (Array.isArray(v)) return v.find((x) => typeof x === 'string' && x) || '';
  if (v && typeof v === 'object') return v.url || v.origin_url || v.large_url || '';
  return '';
}

function imageUrl(v) {
  if (v && typeof v === 'object' && Array.isArray(v.urls)) {
    const base = firstUrl(v.urls);
    if (base && v.uri) return base.replace(/\/+$/, '') + '/' + String(v.uri).replace(/^\/+/, '');
    return base;
  }
  return firstUrl(v);
}

function parseLrc(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;
    const m = /^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/.exec(s);
    if (m) {
      const t = m[3].trim();
      if (t) out.push({ start: Math.round((Number(m[1]) * 60 + Number(m[2])) * 1000) / 1000, text: t });
    } else if (!s.startsWith('[')) out.push({ text: s });
  }
  return out;
}

function extractSubtitles(d) {
  if (!d || typeof d !== 'object') return null;
  const sentences = d.songMakerTeamSentences || d.sentences || d.lyrics || d.subtitles;
  if (Array.isArray(sentences) && sentences.length) {
    const items = [];
    for (const line of sentences) {
      if (typeof line === 'string' && line.trim()) items.push({ text: line.trim() });
      else if (line && typeof line === 'object') {
        const text = line.text || line.content || line.sentence || line.lyric;
        if (text) {
          const item = { text: String(text).trim() };
          if (line.start_time !== undefined || line.startTime !== undefined) item.start = line.start_time ?? line.startTime;
          if (line.end_time !== undefined || line.endTime !== undefined) item.end = line.end_time ?? line.endTime;
          items.push(item);
        }
      }
    }
    if (items.length) return items;
  }
  const lrc = d.lrc || d.lyric || d.lyrics_text || d.lyric_string;
  if (typeof lrc === 'string' && lrc.trim()) return parseLrc(lrc);
  return null;
}

export async function parseQSMusic(url) {
  const session = new Session();
  const headers = { 'User-Agent': UA };
  const data = { platform: '汽水音乐', title: '', desc: '', videoUrl: null, videoList: [], cover: '', author: '', authorId: '', avatar: '', images: [], audioUrl: '', subtitles: [], isPreview: false, fullDuration: null };
  let trackId = extractTrackId(url);
  const applyDuration = (full, clip) => {
    if (typeof full !== 'number' || full <= 0) return;
    data.fullDuration = Math.round(full * 1000) / 1000;
    data.isPreview = typeof clip === 'number' && clip > 0 ? clip < full - 1 : false;
  };

  try {
    const res = await session.get(url, { headers, timeout: 15000 });
    trackId = trackId || extractTrackId(res.url);
    const router = jsonAfter(res.text, /_ROUTER_DATA\s*=\s*/);
    const loader = router?.loaderData || {};
    for (const page of Object.values(loader)) {
      if (!page || typeof page !== 'object') continue;
      const opt = page.videoOptions || {};
      if (Object.keys(opt).length) {
        data.title = data.title || opt.videoName || opt.title || '';
        data.author = data.author || opt.artistName || '';
        data.avatar = data.avatar || firstUrl(opt.artistThumbAvatarArr) || '';
        data.cover = data.cover || cleanUrl(opt.coverURL || opt.firstFrameURL || '');
        const stream = opt.url;
        if (stream) {
          if (/video_mp4|douyinvod\.com/.test(stream)) data.videoUrl = data.videoUrl || cu(stream);
          else data.audioUrl = data.audioUrl || cu(stream);
        }
        data.subtitles = data.subtitles.length ? data.subtitles : (extractSubtitles(opt) || []);
      }
      const lyrics = page.audioWithLyricsOption;
      if (lyrics && typeof lyrics === 'object' && lyrics.url) {
        data.audioUrl = data.audioUrl || cu(lyrics.url);
        data.title = data.title || lyrics.trackName || '';
        data.author = data.author || lyrics.artistName || '';
        data.authorId = data.authorId || String(lyrics.artistIdStr || '');
        data.cover = data.cover || cleanUrl(lyrics.coverURL || '');
        applyDuration(lyrics.duration, lyrics.offsetDuration || lyrics.duration);
      }
      let track = page.trackOptions || page.track || page.seo_track || {};
      if (track?.track && typeof track.track === 'object') track = track.track;
      if (track && typeof track === 'object' && Object.keys(track).length) {
        data.title = data.title || track.name || track.title || '';
        const artist = track.artist || track.artists?.[0]?.user_info || track.artists?.[0] || {};
        if (artist && typeof artist === 'object') {
          data.author = data.author || artist.nickname || artist.name || '';
          data.authorId = data.authorId || String(artist.id || artist.user_id || '');
          data.avatar = data.avatar || imageUrl(artist.avatar_url || artist.url_avatar);
        }
        const album = track.album || {};
        data.cover = data.cover || imageUrl(album.cover_url || album.url_cover) || imageUrl(track.cover_url);
        data.audioUrl = data.audioUrl || cu(track.audio_url || track.play_url || track.main_url || '');
        if (!data.subtitles.length) data.subtitles = extractSubtitles(lyrics || track) || [];
      }
    }
  } catch { /* fall through to payload */ }

  if (!data.title || !(data.videoUrl || data.audioUrl)) {
    if (trackId) {
      const h = { ...headers, 'X-Requested-With': 'XMLHttpRequest', Referer: `https://music.douyin.com/qishui/share/track?track_id=${trackId}` };
      let payload = null;
      for (const p of ['/luna/h5/track_v2', '/luna/h5/seo_track']) {
        try {
          const r = await session.get('https://beta-luna.douyin.com' + p, { headers: h, timeout: 15000 });
          const j = r.jsonSafe();
          if (j && typeof j === 'object') { payload = j; break; }
        } catch { /* next */ }
      }
      if (payload) {
        const track = payload.track || payload.seo_track?.track || {};
        data.title = data.title || track.name || '';
        const artist = track.artists?.[0]?.user_info || track.artists?.[0] || {};
        if (artist && typeof artist === 'object') {
          data.author = data.author || artist.nickname || artist.name || '';
          data.authorId = data.authorId || String(artist.id || artist.user_id || '');
          data.avatar = data.avatar || imageUrl(artist.medium_avatar_url || artist.url_avatar);
        }
        const album = track.album || {};
        data.cover = data.cover || imageUrl(album.cover_url || album.url_cover);
        const player = payload.track_player || {};
        let model = player.video_model;
        if (typeof model === 'string') { try { model = JSON.parse(model); } catch { model = null; } }
        if (model && typeof model === 'object') {
          const video = model.video_list?.[0] || {};
          data.audioUrl = data.audioUrl || cu(video.main_url || video.backup_url || '');
          applyDuration((track.duration || 0) / 1000, model.video_duration);
        }
      }
    }
  }
  data.videoList = data.videoUrl ? [data.videoUrl] : [];
  data.cover = cleanUrl(data.cover);
  return data;
}
