# Excalidraw on Cloudflare

Self-hosted [Excalidraw](https://github.com/excalidraw/excalidraw) on Cloudflare Workers, with accounts, team workspaces, live collaboration, and share links that expire and allow viewing or editing.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/AnasOnGit/excalidraw)

The button copies this repository to your GitHub or GitLab account and deploys it to your Cloudflare account, creating the database on the way. There is nothing to set up afterwards: open the address you get and create an account. Anyone who knows that address can create one too.

## Run it yourself

```bash
pnpm install
pnpm dev          # local
pnpm run deploy   # Cloudflare
pnpm run update-engine   # move to the newest Excalidraw
```

## Components and notes

Select something, right-click and choose **Make component**. Copies of it (duplicate it, or add them from Layers) follow every change to the main one; a copy keeps what you change in it, such as its text, until that same thing changes in the main one. Press `N` for a sticky note; the day it was made is in its corner.

## Updating Excalidraw

The drawing engine is the `@excalidraw/excalidraw` package. `pnpm run update-engine` installs its newest release, redoes our one small patch, runs the checks and lists what to try by hand. Give a version to pick one: `pnpm run update-engine 0.18.1`. Our own features, such as drawings inside blocks (`src/level.ts`, `src/levels.tsx`) and components (`src/component.ts`, `src/components.tsx`), use only its public API and store their data in `customData`, which it leaves alone.

## License

[MIT](LICENSE). The drawing engine is [Excalidraw](https://github.com/excalidraw/excalidraw), also MIT.
