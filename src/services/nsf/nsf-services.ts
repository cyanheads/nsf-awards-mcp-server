/**
 * @fileoverview The process-wide NSF client and what it fills, the lists and the cohorts, created in
 * `setup()`.
 * @module services/nsf/nsf-services
 */

import { CohortReader } from '@/services/cohort/cohort-reader.js';
import { CohortStore } from '@/services/cohort/cohort-store.js';
import type { FilterLookups } from './award-filters.js';
import { type NsfCall, NsfClient } from './nsf-client.js';
import { OrganizationDirectory } from './organizations.js';
import { ProgramDirectory } from './programs.js';

interface NsfServices {
  client: NsfClient;
  cohortReader: CohortReader;
  cohorts: CohortStore;
  organizations: OrganizationDirectory;
  programs: ProgramDirectory;
}

let services: NsfServices | undefined;

/** @param now Clock behind time budgets, the organization and program caches, and cursors. */
export function initNsfServices(now: () => number = Date.now): void {
  const client = new NsfClient(now);
  services = {
    client,
    cohortReader: new CohortReader(client, now),
    cohorts: new CohortStore(now),
    organizations: new OrganizationDirectory(client, now),
    programs: new ProgramDirectory(client, now),
  };
}

/** @throws `Error` before {@link initNsfServices} has run. */
export function getNsfServices(): NsfServices {
  if (!services) throw new Error('NSF services are not initialized: call initNsfServices() first.');
  return services;
}

/** What the filters of one call may ask NSF for. */
export function filterLookups(call: NsfCall): FilterLookups {
  const { organizations, programs } = getNsfServices();
  return {
    organizations: () => organizations.load(call),
    programs: (entries) => programs.resolve(entries, call),
  };
}

/** Rejects requests still waiting for their turn. */
export function disposeNsfServices(): void {
  services?.client.dispose();
  services = undefined;
}
