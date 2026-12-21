# Agent Notes — main-network

## npm workspace structure — lockfile footgun

This repo is an npm-workspaces root (`workspaces: ["safety"]`) but the Docker
builds treat `safety/` as a **standalone** package: they copy
`safety/package*.json` and run `npm ci` against **`safety/package-lock.json`**.

Running `npm install <pkg>` inside `safety/` walks UP to the workspace root and
updates only the **root** `package-lock.json` — `safety/package-lock.json` goes
stale and CI fails with `npm ci` EUSAGE "Missing: ... from lock file".

**After adding/changing any dependency, always regenerate the standalone lockfile:**

```bash
cd safety && npm install --no-workspaces --package-lock-only
```

Validate sync without touching node_modules: `npm ci --no-workspaces --dry-run`

## Verify commands

- Typecheck: `cd safety && npx tsc --noEmit` (slow, several minutes)
- Build: `cd safety && npm run build` (vite frontend + esbuild server bundle)

The server production build is a single esbuild bundle with `--packages=external` —
runtime assets must not depend on loose files outside the bundle.
