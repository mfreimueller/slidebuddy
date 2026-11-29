import path from 'node:path';
import { config } from '../../config.js';
import { JsonRosterSource } from './json_source.js';
import type { RosterListing, RosterSource } from './types.js';

export * from './types.js';
export { JsonRosterSource } from './json_source.js';

export type Roster = RosterSource & { reloadIfChanged(): Promise<RosterListing> };

let roster: Roster | null | undefined;

/** The server's roster, created on first use from ROSTER_DIR. null = courses disabled. */
export function getRoster(): Roster | null {
  if (roster === undefined) {
    const { rosterDir } = config();
    roster = rosterDir ? new JsonRosterSource(path.resolve(rosterDir)) : null;
  }
  return roster;
}

/** For tests: replace the roster (null = disabled, undefined = rebuild from config). */
export function setRoster(next: Roster | null | undefined): void {
  roster = next;
}
