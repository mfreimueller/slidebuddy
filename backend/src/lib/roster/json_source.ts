import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { isYearDeleted } from './excluded.js';
import { parseCourseFile, type ParsedCourseFile } from './schema.js';
import { normalizeEmail, type Course, type RosterError, type RosterListing, type RosterSource, type SchoolYear } from './types.js';

// Roster from hand-placed JSON files, one per course, scanned recursively.
// A file that stops validating keeps serving its last good version (and reports the error),
// so a typo during a lesson doesn't make a course vanish.

export interface JsonRosterOptions {
  /** Courses of an excluded year are hidden everywhere. Evaluated on every read. Defaults to the deleted school years. */
  isYearExcluded?: (yearId: string) => boolean;
}

interface FileEntry {
  signature: string;
  good?: ParsedCourseFile;
  /** Parse / validation error of the current file content. */
  error?: string;
}

const EMPTY: RosterListing = { years: [], courses: [], errors: [], loadedAt: new Date(0).toISOString() };

export class JsonRosterSource implements RosterSource {
  private files = new Map<string, FileEntry>();
  private signature = '';
  private dirError: string | null = null;
  private loadedAt = EMPTY.loadedAt;
  private queue: Promise<unknown> = Promise.resolve();
  private resolved: { courses: Course[]; years: SchoolYear[]; errors: RosterError[] } = { courses: [], years: [], errors: [] };

  constructor(
    readonly dir: string,
    private readonly options: JsonRosterOptions = {}
  ) {}

  /** Rescans and re-parses every file. */
  reload(): Promise<RosterListing> {
    return this.serial(async () => {
      await this.scan(true);
      return this.listing();
    });
  }

  /** Rescans only when a file was added, removed or touched. */
  reloadIfChanged(): Promise<RosterListing> {
    return this.serial(async () => {
      await this.scan(false);
      return this.listing();
    });
  }

  listing(): RosterListing {
    const { courses, years, errors } = this.visible();
    return { years, courses, errors, loadedAt: this.loadedAt };
  }

  course(id: string): Course | null {
    return this.visible().courses.find((c) => c.id === id) ?? null;
  }

  coursesOfTeacher(email: string): Course[] {
    const e = normalizeEmail(email);
    return this.visible().courses.filter((c) => c.teachers.includes(e));
  }

  coursesOfStudent(email: string): Course[] {
    const e = normalizeEmail(email);
    return this.visible().courses.filter((c) => c.students.some((s) => s.email === e));
  }

  /** Files (relative, '/'-separated, sorted) whose last good version belongs to the school year. */
  filesOfYear(yearId: string): string[] {
    return [...this.files]
      .filter(([, e]) => e.good?.year.id === yearId)
      .map(([file]) => file)
      .sort();
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Resolved data minus excluded years. Errors stay, so the teacher still sees broken files. */
  private visible() {
    const excluded = this.options.isYearExcluded ?? isYearDeleted;
    const courses = this.resolved.courses.filter((c) => !excluded(c.schoolYearId));
    const years = this.resolved.years.filter((y) => !excluded(y.id));
    return { courses, years, errors: this.resolved.errors };
  }

  private async scan(force: boolean): Promise<void> {
    let found: Map<string, string>;
    try {
      found = await this.stat();
      this.dirError = null;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      this.dirError = code === 'ENOENT' ? 'Roster folder does not exist' : `Cannot read roster folder: ${(err as Error).message}`;
      found = new Map();
    }
    const signature = [...found].map(([f, s]) => `${f}:${s}`).join('\n');
    if (!force && this.loadedAt !== EMPTY.loadedAt && signature === this.signature && !this.dirError) return;
    this.signature = signature;

    const next = new Map<string, FileEntry>();
    for (const [file, sig] of found) {
      const prev = this.files.get(file);
      if (!force && prev && prev.signature === sig) {
        next.set(file, prev);
        continue;
      }
      const entry: FileEntry = { signature: sig, good: prev?.good };
      try {
        const raw = await readFile(path.join(this.dir, file), 'utf8');
        entry.good = parseCourseFile(JSON.parse(raw));
        entry.error = undefined;
      } catch (err) {
        entry.error = err instanceof SyntaxError ? `Invalid JSON: ${err.message}` : (err as Error).message;
      }
      next.set(file, entry);
    }
    this.files = next;
    this.resolve();
    this.loadedAt = new Date().toISOString();
  }

  /** file (relative, '/'-separated) -> "mtime:size" for every *.json below dir. */
  private async stat(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const walk = async (rel: string): Promise<void> => {
      const entries = await readdir(path.join(this.dir, rel), { withFileTypes: true });
      for (const e of entries) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) await walk(r);
        else if (e.isFile() && e.name.toLowerCase().endsWith('.json')) {
          const s = await stat(path.join(this.dir, r));
          out.set(r, `${s.mtimeMs}:${s.size}`);
        }
      }
    };
    await walk('');
    return out;
  }

  /** Cross-file checks over the last good version of every file. */
  private resolve(): void {
    const errors: RosterError[] = [];
    if (this.dirError) errors.push({ file: '.', message: this.dirError });

    const sorted = [...this.files.keys()].sort();
    const fileErrors = new Map<string, string[]>();
    const addError = (file: string, message: string) => fileErrors.set(file, [...(fileErrors.get(file) ?? []), message]);
    for (const file of sorted) {
      const e = this.files.get(file)!.error;
      if (e) addError(file, e);
    }

    // Duplicate course ids: the first file by path wins.
    const idOwner = new Map<string, string>();
    const unique: string[] = [];
    for (const file of sorted) {
      const good = this.files.get(file)!.good;
      if (!good) continue;
      const owner = idOwner.get(good.course.id);
      if (owner) addError(file, `Course id ${good.course.id} is already used by ${owner}`);
      else {
        idOwner.set(good.course.id, file);
        unique.push(file);
      }
    }

    // Files of one year must agree on its dates; the first file by path is the reference.
    const yearRef = new Map<string, { year: SchoolYear; file: string }>();
    const courses: Course[] = [];
    const years = new Map<string, SchoolYear>();
    for (const file of unique) {
      const { course, year } = this.files.get(file)!.good!;
      const ref = yearRef.get(year.id);
      if (!ref) yearRef.set(year.id, { year, file });
      else if (ref.year.startsOn !== year.startsOn || ref.year.endsOn !== year.endsOn) {
        addError(file, `School year ${year.id} is ${year.startsOn}..${year.endsOn} here but ${ref.year.startsOn}..${ref.year.endsOn} in ${ref.file}`);
        continue;
      }
      courses.push(course);
      years.set(year.id, year);
    }

    for (const [file, messages] of fileErrors) for (const message of messages) errors.push({ file, message });
    this.resolved = {
      courses,
      years: [...years.values()].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)),
      errors,
    };
  }
}
