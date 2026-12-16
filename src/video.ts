import type { Upload } from './youtube.ts';

type VideoDetails = {
  description?: string;
  seconds?: number;
  views?: string;
  status?: 'live' | 'upcoming';
};

function duration(value: string) {
  const match = /^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value);
  if (!match) return;
  const [, days = 0, hours = 0, minutes = 0, seconds = 0] = match;
  return Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

async function details({ video, source }: Upload): Promise<VideoDetails> {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (key) {
    const params = new URLSearchParams({ id: video, part: 'snippet,contentDetails,statistics' });
    const response = await fetch(`https://www.googleapis.com/youtube/v3/videos?${params}`, {
      headers: { 'X-Goog-Api-Key': key }, signal: AbortSignal.timeout(4000),
    });
    if (response.ok) {
      const item = (await response.json()).items?.[0];
      if (item?.snippet?.channelId !== source) return {};
      return {
        description: item.snippet.description,
        seconds: duration(item.contentDetails?.duration),
        views: item.statistics?.viewCount,
        status: item.snippet.liveBroadcastContent,
      };
    }
  }

  const response = await fetch(`https://www.youtube.com/watch?v=${video}&hl=en&gl=US`, {
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) return {};
  const data = (await response.text()).match(/var ytInitialPlayerResponse\s*=\s*(\{.*?\});\s*(?:var |<\/script>)/s);
  if (!data) return {};
  const info = JSON.parse(data[1]).videoDetails;
  if (info?.videoId !== video || info.channelId !== source) return {};
  return {
    description: info.shortDescription,
    seconds: Number(info.lengthSeconds),
    views: info.viewCount,
    status: info.isLive ? 'live' : info.isUpcoming ? 'upcoming' : undefined,
  };
}

async function thumbnail(video: string) {
  const signal = AbortSignal.timeout(5000);
  for (const size of ['maxresdefault', 'hq720', 'hqdefault', 'mqdefault']) {
    const url = `https://i.ytimg.com/vi/${video}/${size}.jpg`;
    const response = await fetch(url, { signal });
    // Missing sizes can return a valid JPEG placeholder with HTTP 404.
    if (!response.ok || !response.headers.get('content-type')?.startsWith('image/jpeg')) {
      await response.body?.cancel();
      continue;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return { url, bytes };
  }
}

export async function loadVideo(upload: Upload) {
  const [metadata, image] = await Promise.all([
    details(upload).catch((): VideoDetails => ({})),
    thumbnail(upload.video).catch(() => undefined),
  ]);
  return { ...metadata, image };
}

export type Video = Awaited<ReturnType<typeof loadVideo>>;
