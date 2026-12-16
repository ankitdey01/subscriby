import {
  ChannelType, InteractionContextType, MessageFlags, PermissionFlagsBits as Permissions,
  SlashCommandBuilder, escapeMarkdown, type ChatInputCommandInteraction,
} from 'discord.js';
import type { Store } from '../store.ts';
import { resolveChannel, type Channel } from '../youtube.ts';
import { paginate } from '../paginate.ts';
import { replyEmbed } from '../reply.ts';

function adminCommand(name: string, description: string) {
  return new SlashCommandBuilder().setName(name).setDescription(description)
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(Permissions.ManageGuild);
}

export const subscribe = {
  data: adminCommand('subscribe', 'Announce new YouTube uploads in a Discord channel')
    .addStringOption(o => o.setName('youtube').setDescription('Channel ID, channel URL or @handle')
      .setRequired(true).setMaxLength(250))
    .addChannelOption(o => o.setName('destination').setDescription('Where to post releases')
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true)),
  async execute(interaction: ChatInputCommandInteraction, store: Store) {
    if (!interaction.inCachedGuild()) return;
    const destination = interaction.options.getChannel('destination', true,
      [ChannelType.GuildText, ChannelType.GuildAnnouncement]);
    const bot = interaction.guild.members.me;
    if (!bot || !destination.permissionsFor(bot).has([
      Permissions.ViewChannel, Permissions.SendMessages, Permissions.EmbedLinks,
    ])) {
      return interaction.reply({
        ...replyEmbed('🔒 I need View Channel, Send Messages and Embed Links in that channel.'),
        flags: MessageFlags.Ephemeral,
      });
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const channel = await resolveChannel(interaction.options.getString('youtube', true));
    if (!channel) {
      return interaction.editReply(replyEmbed('🔎 Could not load this channel. Check the YouTube URL, @handle or channel ID and try again.'));
    }
    const id = store.add(interaction.guildId, destination.id, channel);
    const url = `https://www.youtube.com/channel/${channel.source}`;
    const details = [channel.handle, channel.stats].filter(Boolean).join('  •  ');
    const embed = replyEmbed([details, `📡 New uploads → ${destination}`].filter(Boolean).join('\n\n')).embeds[0]
      .setAuthor({ name: id ? `✅ Saved subscription #${id}` : '📡 Already subscribed' })
      .setTitle(channel.name).setURL(url).setThumbnail(channel.icon)
      .setFooter({ text: 'Check /subscriptions for activation' }).setTimestamp();
    if (channel.banner) embed.setImage(channel.banner);
    return interaction.editReply({ embeds: [embed] });
  },
};

export const unsubscribe = {
  data: adminCommand('unsubscribe', 'Stop a YouTube release subscription')
    .addIntegerOption(o => o.setName('id').setDescription('Subscription number from /subscriptions')
      .setRequired(true).setMinValue(1)),
  async execute(interaction: ChatInputCommandInteraction, store: Store) {
    const id = interaction.options.getInteger('id', true);
    const removed = store.remove(interaction.guildId!, id);
    return interaction.reply({
      ...replyEmbed(removed ? `✅ Removed subscription **#${id}**.` : '🔎 No such subscription in this server.'),
      flags: MessageFlags.Ephemeral,
    });
  },
};

export const subscriptions = {
  data: adminCommand('subscriptions', 'List this server’s YouTube release subscriptions')
    .addIntegerOption(o => o.setName('page').setDescription('Page number').setMinValue(1).setMaxValue(100000)),
  async execute(interaction: ChatInputCommandInteraction, store: Store) {
    const page = interaction.options.getInteger('page') ?? 1;
    const rows = store.list(interaction.guildId!);
    const total = Math.ceil(rows.length / 10);
    if (page > total) {
      const text = total ? `🔎 Choose a page from 1 to ${total}.` : '📡 No subscriptions yet. Use /subscribe to add one.';
      return interaction.reply({ ...replyEmbed(text), flags: MessageFlags.Ephemeral });
    }
    const profiles = new Map<string, Promise<Channel | null>>();
    return paginate(interaction, total, async index => {
      const lines = await Promise.all(rows.slice(index * 10, index * 10 + 10).map(async row => {
        const source = String(row.source);
        if (!profiles.has(source)) profiles.set(source, resolveChannel(source).then(profile => {
          if (profile) store.remember(profile);
          return profile;
        }));
        const profile = await profiles.get(source);
        const name = profile?.name ?? (row.name === source ? 'YouTube channel' : String(row.name));
        const label = escapeMarkdown(name.slice(0, 70));
        const status = Number(row.expires) > Date.now() ? '🟢' : '⏳';
        const stats = profile?.stats ? `\n↳ ${profile.stats.slice(0, 100)}` : '';
        return `${status} **#${row.id}** [${label}](https://www.youtube.com/channel/${source}) → <#${row.destination}>${stats}`;
      }));
      return replyEmbed(lines.join('\n\n')).embeds[0].setTitle('📡 YouTube subscriptions')
        .setFooter({ text: `Page ${index + 1} of ${total}  •  🟢 Active  •  ⏳ Pending` });
    }, page - 1);
  },
};
