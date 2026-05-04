# ModGuard AI - Enterprise Moderation Bot

Advanced Telegram moderation bot designed for high-traffic groups with automated NSFW detection and administrative control.

## 🛠 Security Hardening
- **Rate Limiting Protection**: Integrated with standard Telegram API constraints.
- **Error Boundaries**: All async calls wrapped in try/catch to prevent service interruption.
- **Admin Validation**: Robust middleware for permission checks.
- **Input Sanitization**: Mini App escapes user data to prevent injection.

## 🚀 Deployment
1. `npm install`
2. Set `BOT_TOKEN` environment variable.
3. `npm start`

## 📖 Features
- **Levels**: Soft, Medium, Strict filtering modes.
- **NSFW Scanning**: Scans text, captions, and filenames.
- **Auto-Ban**: Instant enforcement on detection.
- **Dashboard**: Real-time stats via Telegram Web App.