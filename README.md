# Excalidraw on Cloudflare

Self-hosted [Excalidraw](https://github.com/excalidraw/excalidraw) on Cloudflare Workers, with accounts, team workspaces, live collaboration, and share links that expire and allow viewing or editing.

```bash
pnpm install
pnpm dev          # local
pnpm run deploy   # Cloudflare
pnpm run update-engine   # move to the newest Excalidraw
```

## Updating Excalidraw

The drawing engine is the `@excalidraw/excalidraw` package. `pnpm run update-engine` installs its newest release, redoes our one small patch, runs the checks and lists what to try by hand. Give a version to pick one: `pnpm run update-engine 0.18.1`. Our own features, such as drawings inside blocks (`src/level.ts`, `src/levels.tsx`), use only its public API and store their data in `customData`, which it leaves alone.

## License

[MIT](LICENSE). The drawing engine is [Excalidraw](https://github.com/excalidraw/excalidraw), also MIT.
