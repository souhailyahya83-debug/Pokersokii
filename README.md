# Poker (Telegram Mini App + Web)
Texas Hold'em, 6 seats, 3 tables, play-money chips (10,000 start, free refill below 100).

## Run locally
    npm install && npm start      # http://localhost:3000 (open in 2 tabs to play)

## Deploy (Render / Railway / Fly / any VPS with HTTPS)
Environment variables:
- `BOT_TOKEN`   token from @BotFather
- `WEBAPP_URL`  your public https URL, e.g. https://poker.example.com
Start command: `npm start` (the bot starts inside the same process).
Then in @BotFather: /mybots > your bot > Bot Settings > Menu Button (already set by code) or Configure Mini App.

## Notes
- Chips persist in data.json (use a persistent disk, or swap for a real DB).
- Without BOT_TOKEN, Telegram login is NOT verified (dev mode only).
- Not included yet: chat, private tables, hand history, sounds.
