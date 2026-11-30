---
name: create-deck-exercises
description: Writes SlideBuddy exercise blocks (multiple choice, text answer, Parsons line puzzles, open ungraded tasks) as ```exercise fences inside Marp slide decks. Use when asked to write, generate or convert exercises or exercise slides for SlideBuddy decks.
---

# Write SlideBuddy exercises inside a Marp deck

SlideBuddy presents standard Marp decks (markdown, slides separated by `---`).
Decks live in SlideBuddy's database, not in git. Teachers can write exercises
directly in the **deck editor** (Übung slides have forms for multiple choice,
text answer, Parsons puzzle and open question). This skill is for writing
the same exercises as Markdown. They get into a deck by: the **`slidebuddy` CLI**
(pull the deck, edit `deck.md`, push; see the `manage-decks` skill, the usual
way for an agent), pasting into the editor's **Markdown mode** (one slide or
the whole deck), or the **import tool** (`npm run decks:import`, see
`docs/deployment.md`). The validator below applies in all cases and uses the
server's rules.

The one extension is a fenced code block with the info string `exercise` that
holds one exercise as JSON. These are short formative checks
("Wissensfestigung") used live during a presentation: one concept each,
solvable in under two minutes on a phone.

## Deck format

- A slide that contains an ```` ```exercise ```` fence is an **exercise
  slide**. It holds **exactly one** exercise: put a `## Heading` (e.g.
  `## Quick Check: Loops`) and one exercise fence on it. For several exercises
  write several slides, repeating the heading. Two or more fences on one slide
  are rejected (`Slide n: only one exercise per slide (found k).`). Extra prose
  or images on the same slide are fine but keep it short: students see the
  exercise, not the teacher's layout.
- A **dashboard slide** (answer overview for the teacher) is inserted
  automatically after every exercise slide. Do not write one.
- Slides are separated by `---` on its own line. The front matter block at the
  top of the file is not a separator. Do not put `---` inside an exercise.
- Each fence holds exactly one JSON object (not an array, no comments, no
  trailing commas). Do not add an `id`; ids are derived from the deck.
- Invalid JSON or a schema violation makes the deck unpresentable (the editor
  stores it but keeps serving the last version that rendered, and the import
  reports an error); the error names the slide, e.g. `Slide 7, exercise 1: ...`.
- Exercise slides are not visible to students in review mode or in PDF exports.

````md
---

## Quick Check: Loops

```exercise
{
  "type": "mc",
  "title": "Loop range",
  "question": "Which header makes the loop print 0, 1, 2?",
  "options": ["for i in range(3):", "for i in range(1, 3):", "for i in range(2):"],
  "correctIndex": 0
}
```
````

`example.md` next to this file is a deck excerpt with one exercise slide per
type.

## Exercise JSON

Common: `type` is `"mc"`, `"text"`, `"parsons"` or `"open"`. `title` is required, max 120
characters: a short label for the teacher's overview, not the task text.
Strings are trimmed before the limits are checked.

### `mc`: multiple choice (one correct answer)

| Field | Rules |
|---|---|
| `question` | The task text students read. Required, max 2000 characters. |
| `options` | 2 to 8 distinct strings, each 1 to 300 characters. |
| `correctIndex` | Integer, 0-based, pointing at the correct option. |

Distractors are plausible mistakes (off-by-one, wrong operator, confused
concept), not jokes. Keep options short enough to read on a phone. Vary the
position of the correct option.

### `text`: short text answer

| Field | Rules |
|---|---|
| `prompt` | The task text. Required, max 2000 characters. |
| `accepted` | 1 to 20 strings, each 1 to 300 characters. Any match counts. |
| `caseSensitive` | Optional boolean, default `false`. |

Answers are compared trimmed, with whitespace collapsed to single spaces, and
case-folded unless `caseSensitive` is true. List the realistic spellings
(`"POST"`, `"post request"` only if the prompt invites it); do not list case
variants, normalization already handles them. Ask for one term, keyword or
short phrase, never a sentence the student must guess verbatim.

### `parsons`: order the lines

| Field | Rules |
|---|---|
| `description` | The task text. Max 2000 characters, optional (default `""`). |
| `solution` | Lines **in the correct order**, 2 to 30. |
| `redHerrings` | Lines that belong in no correct solution, max 10. Optional. |
| line `code` | One line, 1 to 200 characters, no line breaks, **no leading spaces or tabs** (use `indent`). Trailing spaces are dropped. |
| line `indent` | Integer 0 to 6, nesting level. Default 0. |

Same philosophy as ParsonXam line puzzles:

1. One concept per puzzle, 4 to 10 solution lines. Put the goal and, if useful,
   an example input/output in `description`.
2. The solution must be one definite order (grading is exact-position). Avoid
   neighbouring lines that could swap without changing behaviour.
3. Red herrings are plausible mistakes (off-by-one range, wrong operator),
   never a line that is also valid in the solution. 0 to 3 typical.
4. Match the language of the deck (ask if unclear).

### `open`: open task without a right answer (never graded)

Use it for "research, discuss with your buddy, opinions": there is no right
answer, nothing is scored, and no correct/wrong is ever shown. The teacher sees
every answer with the student's name; the projector shows an anonymous answer
wall (or "N of M done"). Do not use it when you want to check knowledge: use
`mc`, `text` or `parsons` for that.

| Field | Rules |
|---|---|
| `prompt` | The task text. Required, 1 to 2000 characters. Line breaks are kept. |
| `input` | `"text"` (default): students write a free-form answer, 1 to 2000 characters. `"none"`: discussion only, students tap **Done**. |
| `placeholder` | Optional hint inside the text area, max 120 characters. Only with `input: "text"`; rejected with `"none"`. |

Students see only their own answer afterwards, never the other students' answers.
There is nothing to reveal: on an `open` slide the control panel offers no
"Reveal answers" action. Keep one clear task per exercise.

JSON escaping: a `"` inside a string is `\"`, a backslash is `\\`.

## Procedure

1. Ask for or infer: topic, language, which deck and after which slides the
   exercise slides go, how many exercise slides of which types, difficulty, whether
   red herrings are wanted. When converting existing questions, keep the
   teacher's wording where it is already good.
2. Insert the exercise slides into the deck's Markdown (or write a new
   `deck.md`), using the format above. For a deck that already is in
   SlideBuddy, pull it with the CLI (`manage-decks`), or the teacher can copy
   its Markdown from the editor's Markdown mode or download it
   (`Herunterladen (.md)`) to hand it to you.
3. Validate it: `node .claude/skills/create-deck-exercises/validate.mjs <deck.md>`.
   It lists the exercise slides it found (slides counted like Marp) and checks
   every block with the same rules as the server (`backend/src/lib/exercises.ts`).
   Fix every `error:` and rerun until it prints `OK` (warnings are advice).
4. Mentally run each solution once; check that each mc has exactly one
   defensibly correct option and each text prompt has an unambiguous short
   answer.
5. Tell the teacher which slides were added or changed and how they got in:
   pushed with the CLI (`manage-decks`), or to paste in the deck editor's
   Markdown mode (slide or deck), or, for a whole new deck, to import the
   `deck.md` with the import tool.
