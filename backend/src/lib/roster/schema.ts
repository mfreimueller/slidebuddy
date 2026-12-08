import { z } from 'zod';
import type { Course, SchoolYear } from './types.js';

export const emailSchema = z.string().trim().toLowerCase().email();
const email = emailSchema;
const nonEmpty = z.string().trim().min(1);

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'not a valid date');

const schoolYear = z
  .object({
    id: z.string().regex(/^\d{4}\/\d{2}$/, 'expected YYYY/YY, e.g. 2026/27'),
    startsOn: isoDate,
    endsOn: isoDate,
  })
  .refine((y) => y.startsOn < y.endsOn, { message: 'startsOn must be before endsOn', path: ['startsOn'] });

export const courseFileSchema = z
  .object({
    id: z.guid(),
    schoolYear,
    class: nonEmpty,
    subject: nonEmpty,
    name: nonEmpty,
    teachers: z.array(email).min(1),
    students: z.array(z.object({ email, name: nonEmpty, lastName: nonEmpty.optional() })),
  })
  .superRefine((c, ctx) => {
    const seen = new Set<string>();
    c.students.forEach((s, i) => {
      if (seen.has(s.email)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `duplicate student email ${s.email}`, path: ['students', i, 'email'] });
      }
      seen.add(s.email);
    });
  });

/** Student order: `lastName` (fallback `name`), then `name`, then email. */
export function compareStudents(a: Course['students'][number], b: Course['students'][number]): number {
  return (
    (a.lastName ?? a.name).localeCompare(b.lastName ?? b.name, 'de') ||
    a.name.localeCompare(b.name, 'de') ||
    a.email.localeCompare(b.email)
  );
}

export interface ParsedCourseFile {
  course: Course;
  year: SchoolYear;
}

/** Validates the parsed JSON of one course file. Throws a single readable Error listing every problem. */
export function parseCourseFile(json: unknown): ParsedCourseFile {
  const result = courseFileSchema.safeParse(json);
  if (!result.success) {
    throw new Error(result.error.issues.map((i) => `${i.path.join('.') || '(file)'}: ${i.message}`).join('; '));
  }
  const f = result.data;
  return {
    year: f.schoolYear,
    course: {
      id: f.id,
      name: f.name,
      subject: f.subject,
      className: f.class,
      schoolYearId: f.schoolYear.id,
      teachers: [...new Set(f.teachers)],
      students: [...f.students].sort(compareStudents),
    },
  };
}
