const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
} = require('discord.js');
const fs = require('fs');
const path = require('path');

const configPath = path.join(__dirname, 'config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

function calculateProbotAmount(amount, taxPercent = config.probotTaxPercent || 5) {
  const numericAmount = Number(amount);
  const rate = Number(taxPercent) / 100;
  return Math.ceil(numericAmount / (1 - rate));
}

function createBaseEmbed(title, description) {
  return new EmbedBuilder()
    .setTitle(title)
    .setDescription(description)
    .setColor(config.embedColor || '#2b2d31')
    .setTimestamp();
}

module.exports = {
  commandsData: [
    new SlashCommandBuilder()
      .setName('setup-ticket')
      .setDescription('إرسال لوحة فتح التذاكر في الروم الحالي')
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    new SlashCommandBuilder()
      .setName('tax')
      .setDescription('حساب ضريبة بروبوت لأي مبلغ كريدت')
      .addIntegerOption(option =>
        option
          .setName('amount')
          .setDescription('المبلغ الأساسي المطلوب حسابه')
          .setRequired(true)
          .setMinValue(1)
      ),

    new SlashCommandBuilder()
      .setName('payment')
      .setDescription('عرض تعليمات الدفع والضريبة لمبلغ محدد')
      .addIntegerOption(option =>
        option
          .setName('amount')
          .setDescription('المبلغ الأساسي المطلوب تحويله')
          .setRequired(true)
          .setMinValue(1)
      ),

    new SlashCommandBuilder()
      .setName('close')
      .setDescription('إغلاق التذكرة الحالية وإرسال سجل للوج')
      .addStringOption(option =>
        option
          .setName('reason')
          .setDescription('سبب إغلاق التذكرة')
          .setRequired(false)
      )
  ],

  async handleInteraction(interaction) {
    if (interaction.isChatInputCommand()) {
      const { commandName } = interaction;

      if (commandName === 'setup-ticket') {
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('open_ticket')
            .setLabel('فتح تذكرة')
            .setStyle(ButtonStyle.Primary)
        );

        const embed = createBaseEmbed(
          'نظام التذاكر',
          'اضغط على الزر بالأسفل لفتح تذكرة جديدة والتواصل مع الإدارة.'
        );

        await interaction.channel.send({ embeds: [embed], components: [row] });
        return interaction.reply({ content: 'تم إرسال لوحة التذاكر بنجاح.', ephemeral: true });
      }

      if (commandName === 'tax') {
        const baseAmount = interaction.options.getInteger('amount');
        const totalWithTax = calculateProbotAmount(baseAmount);
        const taxOnly = totalWithTax - baseAmount;

        const embed = createBaseEmbed(
          'حاسبة ضريبة بروبوت',
          [
            `المبلغ الأساسي: **${baseAmount}**`,
            `قيمة الضريبة: **${taxOnly}**`,
            `المبلغ المطلوب تحويله: **${totalWithTax}**`
          ].join('\n')
        );

        return interaction.reply({ embeds: [embed] });
      }

      if (commandName === 'payment') {
        const baseAmount = interaction.options.getInteger('amount');
        const totalWithTax = calculateProbotAmount(baseAmount);
        const template =
          config.paymentInfo || 'حوّل {amount} كريدت إلى <@{owner}>';
        const formattedText = template
          .replace('{amount}', totalWithTax)
          .replace('{baseAmount}', baseAmount)
          .replace('{owner}', config.ownerId);

        const embed = createBaseEmbed(
          'معلومات التحويل',
          `${formattedText}\n\nالأمر المقترح: \`${config.probotPrefix || '#'}credit <@${config.ownerId}> ${totalWithTax}\``
        );

        return interaction.reply({ embeds: [embed] });
      }

      if (commandName === 'close') {
        if (!interaction.channel || !interaction.channel.name.startsWith('ticket-')) {
          return interaction.reply({
            content: 'هذا الأمر يُستخدم داخل روم تذكرة فقط.',
            ephemeral: true
          });
        }

        const reason = interaction.options.getString('reason') || 'لم يتم تحديد سبب';
        const logChannel = interaction.guild?.channels.cache.get(config.logChannelId);

        if (logChannel && logChannel.isTextBased()) {
          const logEmbed = createBaseEmbed(
            'سجل إغلاق تذكرة',
            [
              `التذكرة: **${interaction.channel.name}**`,
              `أُغلقت بواسطة: <@${interaction.user.id}>`,
              `السبب: **${reason}**`
            ].join('\n')
          );
          await logChannel.send({ embeds: [logEmbed] });
        }

        await interaction.reply({ content: 'سيتم إغلاق التذكرة خلال 3 ثوانٍ...' });
        setTimeout(() => {
          interaction.channel.delete().catch(() => {});
        }, 3000);
      }
    }

    if (interaction.isButton() && interaction.customId === 'open_ticket') {
      const existingChannel = interaction.guild.channels.cache.find(
        ch => ch.name === `ticket-${interaction.user.id}`
      );

      if (existingChannel) {
        return interaction.reply({
          content: `لديك تذكرة مفتوحة بالفعل: ${existingChannel}`,
          ephemeral: true
        });
      }

      const permissionOverwrites = [
        {
          id: interaction.guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel]
        },
        {
          id: interaction.user.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        }
      ];

      if (config.staffRoleId) {
        permissionOverwrites.push({
          id: config.staffRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory
          ]
        });
      }

      const ticketChannel = await interaction.guild.channels.create({
        name: `ticket-${interaction.user.id}`,
        type: ChannelType.GuildText,
        parent: config.ticketCategoryId || null,
        permissionOverwrites
      });

      const welcomeEmbed = createBaseEmbed(
        'تذكرة جديدة',
        `أهلاً بك <@${interaction.user.id}>، تم إنشاء التذكرة بنجاح. سيقوم فريق الإدارة بالرد عليك قريباً.`
      );

      await ticketChannel.send({
        content: config.staffRoleId ? `<@&${config.staffRoleId}>` : null,
        embeds: [welcomeEmbed]
      });

      return interaction.reply({
        content: `تم فتح تذكرتك بنجاح: ${ticketChannel}`,
        ephemeral: true
      });
    }
  }
};