import { Router } from 'express';
import { env } from '../config/env.js';
import type { BlitzortungProvider } from '../lib/blitzortungProvider.js';
import { providerRegistry } from '../providers/index.js';

export const healthRouter = Router();

const BACKUP_FRESHNESS_MS = 90_000;

healthRouter.get('/', (request, response) => {
  const now = Date.now();
  const providers = providerRegistry.getHealth();
  const diagnostics = providerRegistry.getDiagnostics();
  const blitz = (request.app.locals.blitz as BlitzortungProvider | undefined)?.getHealth();
  const backup = providers.find((provider) => provider.active && provider.lastResult === 'observed'
    && provider.lastSuccessAt !== null && now - provider.lastSuccessAt <= BACKUP_FRESHNESS_MS);
  const limited = providers.find((provider) => provider.active && provider.lastResult === 'limited'
    && provider.observedThrough !== null && now - provider.observedThrough <= BACKUP_FRESHNESS_MS);
  const primaryLive = blitz?.state === 'LIVE';
  const status = primaryLive ? 'ok' : backup || limited ? 'partial' : 'degraded';
  const lastSuccessAt = primaryLive && blitz.lastMessageAgeMs !== null
    ? now - blitz.lastMessageAgeMs
    : backup?.lastSuccessAt ?? limited?.observedThrough ?? null;

  // HTTP 200 is process liveness. Feed readiness is separate: an external
  // provider outage shouldn't trigger a restart loop.
  response.set('Cache-Control', 'no-store').json({
    ok: status !== 'degraded',
    service: 'strikewise-backend',
    configuredProvider: env.LIGHTNING_PROVIDER,
    activeProvider: primaryLive ? 'blitzortung' : backup?.name ?? limited?.name ?? 'none',
    status,
    backupCoverage: limited ? 'limited' : backup ? 'observed' : 'unavailable',
    primaryFeed: blitz?.state ?? 'DOWN',
    dataAgeSec: lastSuccessAt === null ? null : Math.max(0, Math.round((now - lastSuccessAt) / 1000)),
    lastSuccessAt,
    providers,
    diagnostics,
    timestamp: now,
  });
});
