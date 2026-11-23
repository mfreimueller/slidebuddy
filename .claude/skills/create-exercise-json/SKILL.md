---
name: create-exercise-json
description: Creates a JSON file of SlideBuddy exercises (multiple choice, text answer, Parsons line puzzles) that a teacher can import into an exercise set. Use when asked to write, generate or convert exercises for SlideBuddy.
---

# Create a SlideBuddy exercise JSON

A teacher imports the file on the set page: **Import JSON**. The import replaces
the current exercises by default, or appends when the teacher picks "Append".
It is all-or-nothing: one invalid exercise rejects the whole file. A set holds
at most 50 exercises.

These exercises are short formative checks ("Wissensfestigung") used live
during a presentation — one concept each, solvable in under two minutes on a
phone.

## Format

```json
{
  "exercises": [
    {
      "type": "mc",
      "title": "Loop range",
      "question": "Which header makes the loop print 0, 1, 2?",
      "options": ["for i in range(3):", "for i in range(1, 3):", "for i in range(2):"],
      "correctIndex": 0
    },
    {
      "type": "text",
      "title": "HTTP create",
      "prompt": "Which HTTP verb is normally used to create a new resource?",
      "accepted": ["POST"]
    },
    {
      "type": "parsons",
      "title": "Sum of 1 to N",
      "description": "Read n and print 1 + 2 + ... + n.",
      "solution": [
        { "code": "n = int(input())", "indent": 0 },
        { "code": "total = 0", "indent": 0 },
        { "code": "for i in range(1, n + 1):", "indent": 0 },
        { "code": "total += i", "indent": 1 },
        { "code": "print(total)", "indent": 0 }
      ],
      "redHerrings": [{ "code": "for i in range(n):", "indent": 0 }]
    }
  ]
}
```

The top level must be an object with an `exercises` array (1 to 50 entries),
not a bare exercise or array. Do not add `id` fields; ids are generated on
import. A file may mix all types.

## Rules per type

Common: `title` required, max 120 characters — a short label for the teacher's
list, not the task text.

### `mc` — multiple choice (one correct answer)

| Field | Rules |
|---|---|
| `question` | The task text students read. Required, max 2000 characters. |
| `options` | 2 to 8 distinct strings, each max 300 characters. |
| `correctIndex` | Integer pointing at the correct option (0-based). |

Distractors are plausible mistakes (off-by-one, wrong operator, confused
concept), not jokes. Keep options short enough to read on a phone. Vary the
position of the correct option across a file.

### `text` — short text answer

| Field | Rules |
|---|---|
| `prompt` | The task text. Required, max 2000 characters. |
| `accepted` | 1 to 20 strings, each max 300 characters. Any match counts. |
| `caseSensitive` | Optional boolean, default `false`. |

Answers are compared trimmed, with whitespace collapsed to single spaces, and
case-folded unless `caseSensitive` is true. List the realistic spellings
(`"POST"`, `"post request"` only if the prompt invites it) — do not rely on
case variants, normalization already handles them. Ask for one term, keyword
or short phrase, never a sentence the student must guess verbatim.

### `parsons` — order the lines

| Field | Rules |
|---|---|
| `description` | The task text. Max 2000 characters, may be `""`. |
| `solution` | Lines **in the correct order**, 2 to 30. |
| `redHerrings` | Lines that belong in no correct solution, max 10. Optional. |
| line `code` | One line, max 200 characters, no line breaks, **no leading spaces or tabs** (use `indent`). Trailing spaces are dropped. |
| line `indent` | Integer 0 to 6, nesting level (one level = one indent step). Default 0. |

Same philosophy as ParsonXam line puzzles:

1. One concept per puzzle, 4 to 10 solution lines. Put the goal and, if useful,
   an example input/output in `description`.
2. The solution must be one definite order (grading is exact-position). Avoid
   neighbouring lines that could swap without changing behaviour.
3. Red herrings are plausible mistakes (off-by-one range, wrong operator),
   never a line that is also valid in the solution. 0 to 3 typical.
4. Match the language the teacher uses (ask if unclear; default Python).

## Procedure

1. Ask for or infer: topic, language, how many exercises of which types,
   difficulty, whether red herrings are wanted.
2. Write the JSON to a `.json` file, UTF-8, with the structure above.
   `example.json` next to this file has one exercise of each type.
3. Validate it: `node .claude/skills/create-exercise-json/validate.mjs <file.json>`.
   Fix every reported problem and rerun until it prints `OK` (warnings are
   advice, not errors). The validator applies the same rules as the server
   (`backend/src/lib/exercises.ts`).
4. Mentally run each solution once; check that each mc has exactly one
   defensibly correct option and each text prompt has an unambiguous short
   answer.
5. Tell the teacher the file path and how to import it (set page → Import
   JSON, replace or append).
