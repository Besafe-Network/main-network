import express from 'express';
import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';
import { workerSocketHub } from '../shared/worker-transport';

const GITHUB_REPO = process.env.GITHUB_REPO || 'Besafe-Network/main-network';
const VERSION_CACHE_TTL_MS = 10 * 60 * 1000;
let versionCache: { version: string; label: string; source: string } | null = null;
let versionCacheAt = 0;

function toVersionLabel(tag: string, channel: string) {
  const base = String(tag).replace(/^v/i, '');
  return `v${base}${base.includes('-') ? '' : `-${channel}`}`;
}

async function fetchGitHubVersion() {
  const headers = {
    'User-Agent': 'besafe-network-version-check',
    Accept: 'application/vnd.github+json',
  };
  try {
    const rel = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    if (rel.ok) {
      const data: any = await rel.json();
      if (data?.tag_name) {
        const tag = String(data.tag_name);
        return {
          version: tag.replace(/^v/i, ''),
          label: toVersionLabel(tag, data.prerelease ? 'pre' : 'stable'),
          source: 'github-release',
        };
      }
    }
  } catch {}
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/tags?per_page=1`, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) {
      const tags: any = await res.json();
      const tag = tags?.[0]?.name;
      if (tag) {
        return {
          version: String(tag).replace(/^v/i, ''),
          label: toVersionLabel(tag, 'stable'),
          source: 'github-tag',
        };
      }
    }
  } catch {}
  return null;
}

function readPackageVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' && pkg.version && pkg.version !== '0.0.0' ? pkg.version : null;
  } catch {
    return null;
  }
}

export function registerSystemRoutes(app: express.Express, serviceName: string, port: number) {
  app.get('/healthz', (_req, res) => {
    res.status(200).json({ status: 'ok', service: serviceName, uptime: process.uptime() });
  });

  app.get('/readyz', (_req, res) => {
    const isDbReady = mongoose.connection.readyState === 1;
    res.status(isDbReady ? 200 : 503).json({
      status: isDbReady ? 'ready' : 'not-ready',
      service: serviceName,
      dbReady: isDbReady,
    });
  });

  app.get('/api/version', async (_req, res) => {
    if (process.env.APP_VERSION) {
      const raw = process.env.APP_VERSION;
      return res.json({
        version: raw.replace(/^v/i, ''),
        label: /^v/i.test(raw) ? raw : `v${raw}`,
        source: 'env',
      });
    }

    const now = Date.now();
    if (!versionCache || now - versionCacheAt > VERSION_CACHE_TTL_MS) {
      const gh = await fetchGitHubVersion();
      if (gh) {
        versionCache = gh;
        versionCacheAt = now;
      }
    }
    if (versionCache) return res.json(versionCache);

    const pkgVersion = readPackageVersion();
    res.json({
      version: pkgVersion || '0.0.0',
      label: `v${pkgVersion || '0.0.0'}-dev`,
      source: pkgVersion ? 'package' : 'unknown',
    });
  });

  app.get('/api/services/status', async (_req, res) => {
    const [vrchatStatus, discordStatus] = await Promise.all([
      workerSocketHub.request('vrchat-bot', 'status').catch((error: Error) => ({
        status: serviceName === 'all' ? 'in-process' : 'offline',
        error: error.message,
      })),
      workerSocketHub.request('discord-bot', 'status').catch((error: Error) => ({
        status: serviceName === 'all' ? 'in-process' : 'offline',
        error: error.message,
      })),
    ]);

    res.json({
      dashboard: { status: 'online', serviceName, port },
      vrchatBot: vrchatStatus,
      discordBot: discordStatus,
    });
  });
}
