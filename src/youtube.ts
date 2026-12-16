import { XMLParser } from 'fast-xml-parser';
import type { Store } from './store.ts';

export type Upload = {
  source: string;
  video: string;
  author: string;
  title: string;
  published: number;
};

export type Channel = {
  source: string;
  name: string;
  icon: string | null;
  handle?: string;
  stats?: string;
  banner?: string;
};

const channelId = /^UC[\w-]{22}$/;

// Reuse one lookup per creator within a delivery batch or a pagination session.
export function channelProfiles(store: Store) {
  const profiles = new Map<string, Promise<Channel | null>>();
  return function lookup(source: string) {
    const cached = profiles.get(source);
    if (cached) return cached;
    const request = resolveChannel(source).then(profile => {
      if (profile) store.remember(profile);
      return profile;
    });
    profiles.set(source, request);
    return request;
  };
}

async function publicChannel(value: string, id: boolean): Promise<Channel | null> {
  const path = id ? 'channel/' + value : '@' + encodeURIComponent(value.slice(1));
  const response = await fetch('https://www.youtube.com/' + path + '?hl=en&gl=US', {
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return null;
  const data = (await response.text()).match(/var ytInitialData\s*=\s*(\{.*?\});\s*<\/script>/s);
  if (!data) return null;
  const page = JSON.parse(data[1]);
  const info = page.metadata?.channelMetadataRenderer;
  if (!info?.title || !channelId.test(info.externalId) || (id && info.externalId !== value)) return null;
  const header = page.header?.pageHeaderRenderer?.content?.pageHeaderViewModel;
  const rows = header?.metadata?.contentMetadataViewModel?.metadataRows ?? [];
  const labels: string[] = [];
  for (const row of rows) {
    for (const part of row.metadataParts ?? []) {
      const label = part.accessibilityLabel || part.text?.content;
      if (typeof label === 'string' && /subscribers?\b|videos?\b/i.test(label)) labels.push(label);
    }
  }
  return {
    source: info.externalId, name: info.title,
    icon: info.avatar?.thumbnails?.[0]?.url ?? null,
    handle: info.vanityChannelUrl?.match(/\/(@[^/?#]+)/)?.[1],
    banner: header?.banner?.imageBannerViewModel?.image?.sources?.[0]?.url,
    stats: labels.join(' • ').replace(/, /g, ' • ') || undefined,
  };
}

export async function resolveChannel(input: string): Promise<Channel | null> {
  const value = input.trim().replace(/^https?:\/\/(?:www\.|m\.)?youtube\.com\/(?:channel\/)?/i, '')
    .split(/[/?#]/)[0];
  const id = channelId.test(value);
  if (!id && !/^@[^\s]+$/.test(value)) return null;

  try {
    const key = process.env.YOUTUBE_API_KEY?.trim();
    if (key) {
      const params = new URLSearchParams({ part: 'snippet,statistics,brandingSettings', [id ? 'id' : 'forHandle']: value });
      const response = await fetch('https://www.googleapis.com/youtube/v3/channels?' + params, {
        headers: { 'X-Goog-Api-Key': key }, signal: AbortSignal.timeout(5000),
      });
      if (response.ok) {
        const channel = (await response.json()).items?.[0];
        if (!channel) return null;
        const stats = channel.statistics;
        const counts = [];
        if (stats?.subscriberCount && !stats.hiddenSubscriberCount) counts.push(Number(stats.subscriberCount).toLocaleString('en-US') + ' subscribers');
        if (stats?.videoCount) counts.push(Number(stats.videoCount).toLocaleString('en-US') + ' videos');
        return {
          source: channel.id, name: channel.snippet.title, handle: channel.snippet.customUrl,
          icon: channel.snippet.thumbnails?.medium?.url ?? null,
          banner: channel.brandingSettings?.image?.bannerExternalUrl,
          stats: counts.join(' • ') || undefined,
        };
      }
    }
    return await publicChannel(value, id);
  } catch {
    return null;
  }
}

const parser = new XMLParser({
  parseTagValue: false,
  removeNSPrefix: true,
  isArray: tag => tag === 'entry',
});

export function uploads(xml: string, source: string): Upload[] {
  if (/<!DOCTYPE/i.test(xml)) throw new Error('Unexpected document type');
  const feed = parser.parse(xml)?.feed;
  if (feed == null) throw new Error('Expected an Atom feed');
  const result: Upload[] = [];
  for (const entry of feed.entry ?? []) {
    const { channelId, videoId, title, author, published } = entry;
    const date = Date.parse(published);
    if (channelId !== source || typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId)
      || typeof title !== 'string' || !title || typeof author?.name !== 'string'
      || !Number.isFinite(date)) continue;
    result.push({ source, video: videoId, title, author: author.name, published: date });
  }
  return result;
}
