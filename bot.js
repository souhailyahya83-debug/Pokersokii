// Telegram bot (long polling, no extra deps). Started automatically by server.js when BOT_TOKEN + WEBAPP_URL are set.
const T = process.env.BOT_TOKEN, U = process.env.WEBAPP_URL;
const api = (m, b) => fetch(`https://api.telegram.org/bot${T}/${m}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json());
(async () => {
  await api('setChatMenuButton', { menu_button: { type: 'web_app', text: 'العب الآن', web_app: { url: U } } });
  let off = 0;
  for (;;) {
    try {
      const r = await api('getUpdates', { offset: off, timeout: 30 });
      for (const u of r.result || []) {
        off = u.update_id + 1;
        if (u.message) await api('sendMessage', { chat_id: u.message.chat.id, text: '♠️ أهلاً بك في البوكر!\nتكساس هولدم بالرقائق الافتراضية — اضغط للعب.', reply_markup: { inline_keyboard: [[{ text: '🎮 العب الآن', web_app: { url: U } }]] } });
      }
    } catch (e) { await new Promise(r => setTimeout(r, 3000)); }
  }
})();
