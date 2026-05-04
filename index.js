const { Telegraf, Markup } = require('telegraf');
const http = require('http');
const fs = require('fs');
const path = require('path');

const BOT_TOKEN = process.env.BOT_TOKEN;
const PORT = process.env.PORT || 3000;

if (!BOT_TOKEN) {
  console.error('BOT_TOKEN is missing!');
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

// --- In-memory Database ---
const db = {
  settings: {
    filterLevel: 'medium', // soft, medium, strict
    bannedKeywords: ['порно', 'sex', 'casino', 'казино', '18+', 'viagra', 'porn', 'naked'],
  },
  whitelist: new Set(),
  logs: [],
  bannedUsers: new Map() 
};

// --- Security & Utility ---
const logAction = (action, user, reason) => {
  const logEntry = {
    time: new Date().toISOString(),
    action,
    userId: user.id,
    username: (user.username || user.first_name || 'Unknown').replace(/[<>]/g, ''),
    reason
  };
  db.logs.unshift(logEntry);
  if (db.logs.length > 100) db.logs.pop();
  console.log(`[LOG] ${action}: ${user.id} - ${reason}`);
};

const isAdmin = async (ctx) => {
  try {
    if (ctx.chat.type === 'private') return true;
    const member = await ctx.getChatMember(ctx.from.id);
    return ['creator', 'administrator'].includes(member.status);
  } catch (err) {
    console.error('Admin Check Error:', err);
    return false;
  }
};

// --- Content Analysis Logic ---
const analyzeContent = (ctx) => {
  if (db.whitelist.has(ctx.from.id)) return null;

  const message = ctx.message || ctx.editedMessage;
  if (!message) return null;

  let contentFound = false;
  let reason = '';

  // 1. Text Analysis (including captions)
  const textContent = (message.text || message.caption || '').toLowerCase();
  if (db.settings.bannedKeywords.some(word => textContent.includes(word))) {
    contentFound = true;
    reason = 'NSFW/Spam keywords detected in text';
  }

  // 2. Strict Filter Logic for Media
  if (!contentFound && db.settings.filterLevel === 'strict') {
    if (message.sticker || message.animation || message.video) {
      // In strict mode, we flag potential risks even without keywords if metadata or entities are suspicious
      if (message.entities && message.entities.some(e => e.type === 'url')) {
        contentFound = true;
        reason = 'External links in media not allowed in strict mode';
      }
    }
  }

  // 3. Document/File Analysis
  if (message.document && message.document.file_name) {
    const fileName = message.document.file_name.toLowerCase();
    if (db.settings.bannedKeywords.some(word => fileName.includes(word))) {
      contentFound = true;
      reason = 'Prohibited filename detected';
    }
  }

  return contentFound ? reason : null;
};

// --- Core Bot Logic ---
bot.start((ctx) => {
  ctx.reply('🛡️ ModGuard Active.\n\nI monitor groups for NSFW content and auto-ban violators.\n\nCommands:\n/settings - Manage protection\n/whitelist - Exempt a user\n/ban - Manual ban (reply)\n/unban <id> - Remove ban', 
    Markup.keyboard([
      ['📊 Stats', '⚙️ Settings'],
      ['📜 Logs', '🛡️ Whitelist']
    ]).resize()).catch(e => console.error('Start cmd failed', e));
});

bot.on(['message', 'edited_message'], async (ctx, next) => {
  if (!ctx.from || ctx.from.is_bot) return next();

  const violationReason = analyzeContent(ctx);
  if (violationReason) {
    try {
      await ctx.deleteMessage();
      await ctx.banChatMember(ctx.from.id);
      logAction('AUTO_BAN', ctx.from, violationReason);
      ctx.reply(`🚫 User ${ctx.from.first_name || 'User'} has been banned.\nReason: ${violationReason}`).catch(() => {});
    } catch (err) {
      console.error('Moderation Execution Failed:', err.message);
    }
  }
  return next();
});

// --- Admin Command Handlers with Error Boundary ---
bot.command('ban', async (ctx) => {
  try {
    if (!(await isAdmin(ctx))) return;
    if (!ctx.message.reply_to_message) return ctx.reply('⚠️ Please reply to the user you want to ban.');
    
    const target = ctx.message.reply_to_message.from;
    if (target.id === ctx.botInfo.id) return ctx.reply('I cannot ban myself.');

    await ctx.banChatMember(target.id);
    logAction('MANUAL_BAN', target, `Banned by admin ${ctx.from.id}`);
    ctx.reply(`✅ User ${target.username || target.id} banned.`);
  } catch (e) {
    ctx.reply(`❌ Failed to ban: ${e.message}`);
  }
});

bot.command('unban', async (ctx) => {
  try {
    if (!(await isAdmin(ctx))) return;
    const args = ctx.message.text.split(' ');
    if (args.length < 2 || isNaN(args[1])) return ctx.reply('Usage: /unban <userId>');
    
    const userId = parseInt(args[1]);
    await ctx.unbanChatMember(userId);
    logAction('UNBAN', { id: userId }, 'Unbanned via command');
    ctx.reply(`✅ User ${userId} unbanned.`);
  } catch (e) {
    ctx.reply(`❌ Could not unban: ${e.message}`);
  }
});

bot.command('whitelist', async (ctx) => {
  try {
    if (!(await isAdmin(ctx))) return;
    if (!ctx.message.reply_to_message) return ctx.reply('Reply to a user to whitelist them.');
    
    const target = ctx.message.reply_to_message.from;
    db.whitelist.add(target.id);
    ctx.reply(`⭐ ${target.first_name} is now whitelisted.`);
  } catch (e) {
    console.error(e);
  }
});

bot.hears('⚙️ Settings', async (ctx) => {
  if (!(await isAdmin(ctx))) return;
  ctx.reply('Select Moderation Sensitivity Level:', Markup.inlineKeyboard([
    [Markup.button.callback('Soft', 'set_soft'), Markup.button.callback('Medium', 'set_medium'), Markup.button.callback('Strict', 'set_strict')]
  ])).catch(e => console.error(e));
});

bot.action(/set_(.+)/, async (ctx) => {
  try {
    if (!(await isAdmin(ctx))) return ctx.answerCbQuery('Unauthorized');
    const level = ctx.match[1];
    db.settings.filterLevel = level;
    await ctx.answerCbQuery(`Filter set to ${level}`);
    await ctx.editMessageText(`✅ Protection level updated to: ${level.toUpperCase()}`);
  } catch (e) {
    console.error(e);
  }
});

bot.hears('📜 Logs', async (ctx) => {
  if (!(await isAdmin(ctx))) return;
  const recentLogs = db.logs.slice(0, 5).map(l => `• ${l.time.split('T')[1].split('.')[0]} | ${l.action} | ${l.username}`).join('\n') || 'No logs yet.';
  ctx.reply(`📋 Recent Activity:\n\n${recentLogs}`).catch(e => console.error(e));
});

bot.catch((err, ctx) => {
  console.error(`Uncaught error for ${ctx.updateType}:`, err);
});

// --- HTTP Health Check & Mini App Server ---
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  
  if (req.url === '/health') {
    res.writeHead(200);
    return res.end('OK');
  }

  if (req.url === '/' || req.url === '/index.html') {
    fs.readFile(path.join(__dirname, 'index.html'), (err, data) => {
      if (err) {
        res.writeHead(500);
        res.end('Server Error');
      } else {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(data);
      }
    });
  } else if (req.url === '/api/stats') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      logs: db.logs,
      settings: db.settings,
      whitelistCount: db.whitelist.size
    }));
  } else {
    res.writeHead(404);
    res.end('Not Found');
  }
});

server.listen(PORT, () => {
  console.log(`Web Server active on port ${PORT}`);
  bot.launch().then(() => console.log('Bot launched successfully')).catch(err => {
    console.error('Launch Failed:', err);
    process.exit(1);
  });
});

// --- Graceful Shutdown ---
const shutdown = (signal) => {
  console.log(`Received ${signal}. Shutting down...`);
  bot.stop(signal);
  server.close(() => {
    console.log('HTTP server closed.');
    process.exit(0);
  });
};

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));