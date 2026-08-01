# 法令引き

e-Gov法令API Version 2の現行法令を、法令名・略称・読み・本文のことばから探し、公式原文と引用情報へ進む日本語サービスです。

- Production: <https://hourei-hiki.yhay81.com>
- Source and processing: [SOURCE.md](SOURCE.md)
- Privacy: [PRIVACY.md](PRIVACY.md)

## Development

```powershell
npm install
npm run check
npm test
npm run build
```

Cloudflare Workers、Hono JSX、Vite+、D1、Durable Objectsで動作します。アカウント機能はありません。

## Release

```powershell
npx wrangler d1 migrations apply hourei-hiki --remote
npm run deploy
npm run indexnow
npm run metrics
```
