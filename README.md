# DropSignal v3 (Cloudflare Workers + D1)

Fast, private, mobile-first new music release & official music-video tracker running on **Cloudflare Workers + D1** ($0/month free tier).

## How to Launch (No Terminal Commands Needed)

1. **Try it locally right now:**
   Double-click **`Start DropSignal (Local).bat`** in this folder.
   - Your browser opens automatically to `http://localhost:5173`.
   - On first visit, the UI walks you through choosing your password and (optionally) pasting your YouTube / Last.fm API keys.
   - Your 1,333 artists, 438 YouTube channels, ratings, and blacklist are already loaded!

2. **Put it online for your PC & Android phone ($0/month):**
   Double-click **`Deploy DropSignal (Cloudflare).bat`** in this folder.
   - It opens your browser to sign in to Cloudflare (a free Cloudflare account works).
   - It automatically creates your database, imports all 1,333 artists & 438 YouTube channels, and publishes your personal `https://dropsignal.<your-name>.workers.dev` URL.
   - Open that URL on your Android phone → Chrome menu → **Install app** (Add to Home screen), create your password in the UI, and you're done!
