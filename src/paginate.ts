import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
  type ChatInputCommandInteraction, type EmbedBuilder,
} from 'discord.js';
import { replyEmbed } from './reply.ts';

// Adapted from sync-main-music-bot-djs/src/structure/functions/paginate.ts for private replies.
export async function paginate(interaction: ChatInputCommandInteraction, total: number,
  render: (index: number) => Promise<EmbedBuilder>, currentPage = 0) {
  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  }

  function button(action: string, id: string, fallback: string) {
    return new ButtonBuilder()
      .setCustomId(`pagination-${action}Page`)
      .setEmoji(interaction.client.emojis.cache.get(id) ?? fallback)
      .setStyle(action === 'close' ? ButtonStyle.Danger : ButtonStyle.Primary);
  }

  const buttons = [
    button('first', '1062415235241222154', '⏮️'),
    button('previous', '1062415226219266068', '◀️'),
    button('close', '1026545632686653550', '✖️'),
    button('next', '1062415230971424808', '▶️'),
    button('last', '1062415239020302437', '⏭️'),
  ];
  const last = total - 1;
  let embed = await render(currentPage);
  const row = new ActionRowBuilder<ButtonBuilder>().setComponents(buttons);
  function page(closed = false) {
    buttons[0].setDisabled(closed || currentPage === 0);
    buttons[1].setDisabled(closed || currentPage === 0);
    buttons[2].setDisabled(closed);
    buttons[3].setDisabled(closed || currentPage === last);
    buttons[4].setDisabled(closed || currentPage === last);
    return { embeds: [embed], components: [row] };
  }

  const message = await interaction.editReply(page());
  const collector = message.createMessageComponentCollector({ componentType: ComponentType.Button, time: 300_000 });
  let revision = 0;
  collector.on('collect', i => {
    if (i.user.id !== interaction.user.id) {
      return i.reply({ ...replyEmbed('❌ This is not your message.'), flags: MessageFlags.Ephemeral }).catch(console.error);
    }
    switch (i.customId) {
      case 'pagination-firstPage': currentPage = 0; break;
      case 'pagination-previousPage': currentPage = Math.max(0, currentPage - 1); break;
      case 'pagination-nextPage': currentPage = Math.min(last, currentPage + 1); break;
      case 'pagination-lastPage': currentPage = last; break;
      case 'pagination-closePage':
        collector.stop('closed');
        return i.update(page(true)).catch(console.error);
    }
    const request = ++revision;
    const index = currentPage;
    return i.deferUpdate().then(async () => {
      const next = await render(index);
      if (request !== revision) return;
      embed = next;
      await interaction.editReply(page());
    }).catch(console.error);
  });
  collector.on('end', (_, reason) => {
    revision++;
    if (reason === 'time') interaction.editReply(page(true)).catch(console.error);
  });
}
