import path from 'node:path';
import { config } from '../../config.js';
import { isYearDeleted } from './excluded.js';
import { JsonRosterSource } from './json_source.js';
import type { RosterListing, RosterSource } from './types.js';

export * from './types.js';
export { JsonRosterSource } from './json_source.js';
export { isYearDeleted, markYearDeleted, setDeletedYears, loadDeletedYears } from './excluded.js';

export type Roster = RosterSource & {
  reloadIfChanged(): Promise<RosterListing>;
  /** Roster-relative paths of the files that define courses of the year (to tell the teacher what to remove). */
  filesOfYear(yearId: string): string[];
};

let roster: Roster | null | undefined;

/** The server's roster, created on first use from ROSTER_DIR. null = courses disabled. */
export function getRoster(): Roster | null {
  if (roster === undefined) {
    const { rosterDir } = config();
    roster = rosterDir ? new JsonRosterSource(path.resolve(rosterDir), { isYearExcluded: isYearDeleted }) : null;
  }
  return roster;
}

/** For tests: replace the roster (null = disabled, undefined = rebuild from config). */
export function setRoster(next: Roster | null | undefined): void {
  roster = next;
}
