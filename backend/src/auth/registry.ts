import { config, providerSettings } from '../config.js';
import { emailProvider } from './providers/email.js';
import type { LoginProvider, ProvisioningPolicy } from './types.js';

export interface ProviderEntry {
  provider: LoginProvider;
  policy: ProvisioningPolicy;
}

// To add a provider: write src/auth/providers/<name>.ts and list it here. Nothing else changes.
const FACTORIES: Record<string, () => LoginProvider> = {
  email: () => emailProvider,
};

function policyFor(id: string): ProvisioningPolicy {
  const { policy, allowedEmailDomains } = providerSettings(id);
  if (policy === 'existing-only') return { provisioning: 'existing-only' };
  if (policy === 'auto-create') {
    if (allowedEmailDomains.length === 0) {
      throw new Error(`Provider "${id}": policy auto-create needs AUTH_${id.toUpperCase()}_ALLOWED_EMAIL_DOMAINS`);
    }
    return { provisioning: 'auto-create', allowedEmailDomains };
  }
  throw new Error(`Provider "${id}": unknown policy "${policy}" (use existing-only or auto-create)`);
}

let cache: Map<string, ProviderEntry> | null = null;

// Throws on an unknown id or a bad policy, so a typo in AUTH_PROVIDERS stops the server at startup.
export function loadProviders(): Map<string, ProviderEntry> {
  const entries = new Map<string, ProviderEntry>();
  for (const id of config().authProviders) {
    const make = FACTORIES[id];
    if (!make) throw new Error(`Unknown AUTH_PROVIDERS entry "${id}". Known: ${Object.keys(FACTORIES).join(', ')}`);
    entries.set(id, { provider: make(), policy: policyFor(id) });
  }
  if (entries.size === 0) throw new Error('AUTH_PROVIDERS must enable at least one provider');
  return entries;
}

export function providers(): Map<string, ProviderEntry> {
  return (cache ??= loadProviders());
}

// Called at startup so a misconfiguration fails fast instead of at the first sign-in.
export function validateProviders(): void {
  providers();
}

export function getProvider(id: string): ProviderEntry | undefined {
  return providers().get(id);
}

// For tests: add a provider without a factory entry.
export function registerProvider(provider: LoginProvider, policy: ProvisioningPolicy = { provisioning: 'existing-only' }): void {
  providers().set(provider.id, { provider, policy });
}

export function resetProviders(): void {
  cache = null;
}
