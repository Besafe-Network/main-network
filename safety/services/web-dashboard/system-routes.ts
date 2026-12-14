import express from 'express';
import mongoose from 'mongoose';
import { execSync } from 'child_process';
import { workerSocketHub } from '../shared/worker-transport';

const GITHUB_REPO = process.env.GITHUB_REPO || 'Besafe-Network/main-network';
const VERSION_CACHE_TTL_MS = 10 * 60 * 1000;
let versionCache: { version: string; label: string; source: string } | null = null;
let versionCacheAt = 0;

async function fetchGitHubCommit() {
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/commits?per_page=1`, {
      headers: {
        'User-Agent': 'besafe-network-version-check',
        Accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const commits: any = await res.json();
    const sha = commits?.[0]?.sha;
    if (!sha) return null;
    const shortSha = String(sha).slice(0, 7);
    return {
      version: shortSha,
      label: shortSha,
      source: 'github-commit',
    };
  } catch {
    return null;
  }
}

function localGitCommit() {
  try {
    return execSync('git rev-parse --short HEAD', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim() || null;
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
    const now = Date.now();
    if (!versionCache || now - versionCacheAt > VERSION_CACHE_TTL_MS) {
      const gh = await fetchGitHubCommit();
      if (gh) {
        versionCache = gh;
        versionCacheAt = now;
      }
    }
    if (versionCache) return res.json(versionCache);

    const sha = localGitCommit();
    res.json({
      version: sha || 'unknown',
      label: sha || 'unknown',
      source: sha ? 'git' : 'unknown',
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
