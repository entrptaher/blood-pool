/**
 * Environment configuration shared by `bp worker` and `bp api`: runtime options, adapter manifests
 * and destination drivers. A manifest naming a destination without a BP_DESTINATION_<ID>_URL
 * variable is a startup error, never a runtime surprise.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DestinationDriver } from '../contract.js';
import { createHttpDriver } from '../effects/index.js';

/** The directory containing adapters/ and dist/, resolved from this module — never from cwd. */
export const PACKAGE_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

export class ConfigError extends Error {}

export interface RuntimeEnv {
  adaptersDir: string;
  workRoot: string;
  concurrency: number;
  leaseSeconds: number;
  allowDegradedIsolation: boolean;
  apiPort: number;
}

export interface ManifestInfo {
  name: string;
  file: string;
  destinations: string[];
}

function integerEnv(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max = Number.MAX_SAFE_INTEGER): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be an integer between ${min} and ${max}, got ${JSON.stringify(raw)}`);
  }
  return value;
}

const truthy = (value: string | undefined) => value === '1' || value === 'true';

export function readRuntimeEnv(env: NodeJS.ProcessEnv = process.env): RuntimeEnv {
  return {
    adaptersDir: env.BP_ADAPTERS_DIR ?? join(PACKAGE_ROOT, 'adapters'),
    workRoot: env.BP_WORK_ROOT ?? join(tmpdir(), 'bp-work'),
    concurrency: integerEnv(env, 'BP_CONCURRENCY', 4, 1),
    leaseSeconds: integerEnv(env, 'BP_LEASE_SECONDS', 30, 1),
    allowDegradedIsolation: truthy(env.BP_ALLOW_DEGRADED_ISOLATION),
    apiPort: integerEnv(env, 'BP_API_PORT', 8080, 0, 65535),
  };
}

export function loadManifests(adaptersDir: string): ManifestInfo[] {
  if (!existsSync(adaptersDir)) {
    throw new ConfigError(`adapters directory not found: ${adaptersDir} (set BP_ADAPTERS_DIR)`);
  }
  const manifests: ManifestInfo[] = [];
  for (const entry of readdirSync(adaptersDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = join(adaptersDir, entry.name, 'manifest.json');
    if (!existsSync(file)) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    } catch (error) {
      throw new ConfigError(`cannot read manifest ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
    const destinations = parsed.destinations;
    if (destinations !== undefined && (typeof destinations !== 'object' || destinations === null)) {
      throw new ConfigError(`manifest ${file}: destinations must be an object`);
    }
    manifests.push({
      name: typeof parsed.name === 'string' ? parsed.name : entry.name,
      file,
      destinations: Object.keys(destinations ?? {}),
    });
  }
  return manifests;
}

/** BP_DESTINATION_<ID>_URL where <ID> is the destination id uppercased, non-alphanumerics become _. */
export function destinationVar(destination: string, suffix: 'URL' | 'QUERY_URL' | 'DEDUPE'): string {
  return `BP_DESTINATION_${destination.toUpperCase().replace(/[^A-Za-z0-9]/g, '_')}_${suffix}`;
}

function driverFor(id: string, tag: string, env: NodeJS.ProcessEnv): DestinationDriver {
  const queryUrl = env[`BP_DESTINATION_${tag}_QUERY_URL`];
  return createHttpDriver({
    id,
    url: env[`BP_DESTINATION_${tag}_URL`]!,
    ...(queryUrl !== undefined && { queryUrl }),
    dedupe: truthy(env[`BP_DESTINATION_${tag}_DEDUPE`]),
  });
}

export function buildDrivers(manifests: ManifestInfo[], env: NodeJS.ProcessEnv = process.env): Map<string, DestinationDriver> {
  const drivers = new Map<string, DestinationDriver>();
  for (const key of Object.keys(env)) {
    // _QUERY_URL is a companion of a send URL, not a destination of its own.
    if (key.endsWith('_QUERY_URL')) continue;
    const match = /^BP_DESTINATION_(.+)_URL$/.exec(key);
    if (!match || !env[key]) continue;
    const tag = match[1]!;
    drivers.set(tag.toLowerCase(), driverFor(tag.toLowerCase(), tag, env));
  }
  for (const manifest of manifests) {
    for (const destination of manifest.destinations) {
      const variable = destinationVar(destination, 'URL');
      if (!env[variable]) {
        throw new ConfigError(
          `adapter "${manifest.name}" names destination "${destination}" but ${variable} is not set; ` +
            `set ${variable} to the destination endpoint before starting`,
        );
      }
      // Key by the manifest's exact id: the uppercased variable name is lossy for ids with dashes.
      const tag = destination.toUpperCase().replace(/[^A-Za-z0-9]/g, '_');
      drivers.set(destination, driverFor(destination, tag, env));
    }
  }
  return drivers;
}