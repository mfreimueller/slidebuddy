# Agent workflow

## Coordinator and implementers

- The main session (Opus) is the coordinator: it writes specs and tasks, dispatches each task to a
  subagent, and reviews the result. It does not implement features itself beyond small review fixes.
- Implementation is done by **Sonnet** subagents (Agent tool with `model: "sonnet"`).
- Each task handed to a subagent is self-contained: the spec section it implements, the files involved,
  acceptance criteria, and the commands that verify it (tests, lint, type check).
- The coordinator reviews every result critically (diff, tests, lint) before it is committed or merged.

## Specs

- Specs live in `docs/` and are the source of truth for a feature; tasks reference their sections.
