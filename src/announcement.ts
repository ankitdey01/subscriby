import { createHash } from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionFlagsBits, RESTJSONErrorCodes,
  escapeMarkdown, type Client,
} from 'discord.js';
import type { Delivery, Store } from './store.ts';
import { resolveChannel, type Channel } from './youtube.ts';
import { loadVideo, type Video } from './video.ts';

function excerpt(description = '') {
  const text = description.split(/\r?\n/)
    .map(line => line.replace(/(?:https?:\/\/|www\.)\S+|(?:^|\s)[#@]\S+/gi, '').trim())
    .find(line => line.length >= 12 && !/^(?:subscribe\b|follow me\b|\d+:\d+)/i.test(line));
  if (!text) return;
  const short = text.length <= 160 ? text : text.slice(0, 157).replace(/\s+\S*$/, '') + '…';
  return escapeMarkdown(short);
}

function videoInfo(video: Video) {
  const parts = [];
  if (video.status === 'live') parts.push('Live now');
  else if (video.status === 'upcoming') parts.push('Upcoming');
  else if (video.seconds && video.seconds > 0) {
    const hours = Math.floor(video.seconds / 3600);
    const minutes = Math.floor(video.seconds / 60) % 60;
    const seconds = String(video.seconds % 60).padStart(2, '0');
    parts.push(hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`);
  }
  if (Number(video.views) > 0 && video.status !== 'upcoming') {
    parts.push(`${Number(video.views).toLocaleString('en-US')} ${Number(video.views) === 1 ? 'view' : 'views'}`);
  }
  return parts.join('   •   ') || 'YouTube';
}

export function announcement(job: Delivery, profile: Channel | null, video: Video, attach: boolean) {
  const watch = `https://www.youtube.com/watch?v=${job.video}`;
  const channel = `https://www.youtube.com/channel/${job.source}`;
  const creator = profile?.name ?? job.author;
  const icon = profile?.icon ?? job.icon;
  const file = attach && video.image ? { attachment: video.image.bytes, name: 'thumbnail.jpg' } : null;
  const embed = new EmbedBuilder()
    .setColor(0xff0033)
    .setAuthor({ name: creator, url: channel, iconURL: icon ?? undefined })
    .setTitle(job.title.slice(0, 256))
    .setURL(watch)
    .setImage(file ? 'attachment://thumbnail.jpg' : video.image?.url ?? `https://i.ytimg.com/vi/${job.video}/hqdefault.jpg`)
    .setFooter({ text: videoInfo(video) })
    .setTimestamp(job.published);
  const description = excerpt(video.description);
  if (description && description !== job.title) embed.setDescription(description);
  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setStyle(ButtonStyle.Link).setEmoji('▶️').setLabel('Watch on YouTube').setURL(watch),
    new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(profile?.handle?.slice(0, 80) || 'Visit channel').setURL(channel),
  );
  return {
    embeds: [embed], components: [buttons], allowedMentions: { parse: [] },
    files: file ? [file] : [],
    nonce: createHash('sha256').update(job.destination + job.video).digest('hex').slice(0, 24),
    enforceNonce: true,
  };
}

export function deliveryWorker(client: Client, store: Store) {
  let running = false;
  return async function deliver() {
    if (running || !client.isReady()) return;
    running = true;
    const profiles = new Map<string, Channel | null>();
    let previous: { id: string; video: Video } | undefined;
    try {
      while (client.isReady()) {
        const job = store.next();
        if (!job) break;
        try {
          const channel = await client.channels.fetch(job.destination);
          if (!channel?.isSendable()) throw new Error('Destination unavailable');
          const [profile, video] = await Promise.all([
            profiles.has(job.source) ? profiles.get(job.source)! : resolveChannel(job.source),
            previous?.id === job.video ? previous.video : loadVideo(job),
          ]);
          if (profile && !profiles.has(job.source)) store.remember(profile);
          profiles.set(job.source, profile);
          previous = { id: job.video, video };
          // An unsubscribe can cancel this delivery during the network requests.
          if (!store.pending(job)) continue;
          // YouTube can announce an upload before its thumbnail is available.
          if (!video.image && !job.attempts && Date.now() - job.published < 120_000) {
            store.finish(job, false);
            continue;
          }
          const attach = 'permissionsFor' in channel && channel.permissionsFor(client.user)?.has(PermissionFlagsBits.AttachFiles);
          await channel.send(announcement(job, profile, video, !!attach));
          store.finish(job, true);
        } catch (error) {
          if (error instanceof Error && 'code' in error && error.code === RESTJSONErrorCodes.UnknownChannel) {
            store.removeDestination(job.destination);
            continue;
          }
          store.finish(job, false);
          console.error(`Delivery failed for ${job.video} in ${job.destination}`, error);
        }
      }
    } finally {
      running = false;
    }
  };
}
