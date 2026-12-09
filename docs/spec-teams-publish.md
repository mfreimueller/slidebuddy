# Spec: publish slides to MS Teams

Status: draft 2026-11-30, not implemented. Blocked on the spike (§2) and the renderer decision (§4).
Builds on spec-courses.md. No Figma designs yet.

## 1. Goal and decisions

After a lesson the class finds the slides as a **PDF in the Files of its Teams channel**, announced by a post.

Decided by the teacher on 2026-11-30:

- The file itself goes to Teams; a link to SlideBuddy is not enough.
- Transport: one Power Automate / Teams Workflows webhook per course (receiving a card is confirmed to work).
- Every course has its own standard channel.
- Ending a course presentation offers a checkbox.
- The teacher's course page can publish any assigned deck at any time (e.g. slides that used to be on Moodle).

Assumptions (not yet confirmed):

- The checkbox is ticked by default when the course has a webhook.
- A presentation that expires (`expireStale`) publishes nothing; the course page covers it.
- A PDF holds slides 1..N, not only today's slides (no start slide is stored).
- Ad-hoc presentations cannot publish (no course).

## 2. Spike: does the flow accept a file? (do this first)

The existing flow only posts a card. It must also store a file. Documented: the SharePoint connector is Standard
tier; the trigger outputs a body "identical to request body sent to trigger"; a Power Automate message may be up to
100 MB. **Not documented:** whether the Teams webhook trigger accepts extra JSON fields, and whether it has its own
size limit. The 28 KB limit is documented for posting messages.

Request sent by SlideBuddy: the usual card envelope plus one extra object.

```json
{
  "type": "message",
  "attachments": [{ "contentType": "application/vnd.microsoft.card.adaptive", "content": { } }],
  "slidebuddy": { "version": 1, "fileName": "x.pdf", "contentBase64": "..." }
}
```

Flow, after the trigger "When a Teams webhook request is received":

1. SharePoint **Create file**: site = the team's site, folder = the channel's folder, file name =
   `triggerBody()?['slidebuddy']?['fileName']`, content = `base64ToBinary(triggerBody()?['slidebuddy']?['contentBase64'])`.
   Runs only when `slidebuddy` is present, so test cards still work.
2. Post to the channel, with a link to the created file.

Passes when a small PDF and a PDF of about 8 MB both arrive intact and the post links to the file.
If it fails: send the PDF to the channel's email address instead (nodemailer exists; 10 MB per attachment; IT or the
team owner must accept the sender). §3 and §5 stay the same apart from the stored address.

## 3. Publishing

### 3.1 Data (new migration)

- `course_teams`: `course_id CHAR(36) PRIMARY KEY`, `webhook_url TEXT`, `updated_at`, `updated_by`.
- `course_publications`: `id`, `course_id`, `deck_slug`, `max_slide`, `file_name`,
  `status ENUM('sent', 'failed')`, `error VARCHAR(255) NULL`, `created_at`, `created_by`. The PDF is not stored.

Deleting a school year deletes its rows in both tables.

### 3.2 API (below `/api/teacher/courses/:id`, teachers of the course only)

| Method | Path | |
|---|---|---|
| GET | `/teams` | `{ configured, host }`, never the URL |
| PUT, DELETE | `/teams` | set or remove the webhook URL |
| POST | `/teams/test` | posts a test card |
| GET | `/decks/:slug/publish?maxSlide=N` | title, css and slides to print |
| POST | `/decks/:slug/publications` | PDF plus `maxSlide`; forwards it to Teams |
| GET | `/publications` | history |

- Slides are selected by `visibleSlides(kinds, { mode: 'review', maxSlide })`: never exercises or dashboards.
- Archived courses: `409 ARCHIVED` for everything that writes or sends.
- Agent tokens keep having no access.
- Publishing never changes `unlocked_to`.

### 3.3 Sending

- The server forwards the PDF while the request is open: 60 s timeout, no outbox and no automatic retry.
  The teacher retries with a button. A retry after a timeout may post twice; the UI says so.
- A 2xx means the flow **accepted** the request, not that the file arrived. The UI says "handed to Teams".
- File name: `<course> - <deck title> - <YYYY-MM-DD HHmm>.pdf`, without characters SharePoint forbids. The time
  keeps names unique, because what Create file does with an existing name is not documented.

### 3.4 Security

- The webhook URL is a secret: never returned by the API, never logged, not part of stored errors.
- Only `https`, default port, no credentials, host on an allowlist of Power Automate hosts (fixed after checking the
  real URL), `redirect: 'error'`. Checked on save and before every send.
- The upload must start with `%PDF-` and be at most 10 MB; `Content-Length` is checked before reading.

## 4. Rendering the PDF (open decision)

There is no server-side PDF today, only `window.print()`. The server runs Uberspace 7 (CentOS 7 based), where a
current Chromium is not expected to run (not tested).

| Option | For | Against |
|---|---|---|
| **R1 Teacher's browser** (recommended) | no new server; the app is open when the lesson ends | slides are images, so an invisible text layer is needed for search and copying; tab stays open; differs per browser |
| R2 Render service (Chromium in a container) | real PDF, independent of the browser | another host to run, pay for and secure |
| R3 Move to Uberspace 8, Chromium there | real PDF, one host | migration; Chromium there not verified |

R1: render the slides of the publish response as in `PrintSheet`, wait for fonts and images, rasterise each at 2x to
JPEG, add an invisible text layer, build the PDF in the browser, upload it. If it exceeds 10 MB, lower the JPEG quality
once, then fail with a clear message. Prove R1 on a real deck with code, math and images before building the rest.

## 5. Teacher app (de and en)

- **Course page, settings:** webhook URL field (write-only), "Send test", "Remove", short setup help.
- **Course page, deck row:** "Publish to Teams" opens a dialog with "Unlocked slides (1-N)" (default, when N >= 1),
  "Whole deck", or "Up to slide ...". Choosing beyond N warns that the slides are not unlocked yet. Shows the last
  publication of the deck.
- **End dialog (course presentations with a webhook):** checkbox "Publish slides to Teams", ticked. After a
  successful end the app goes to the course page, which starts the same publish with the deck's `unlocked_to`.
  A failed publish never affects the ended presentation.
- **Progress:** rendering (slide x of n), sending, handed over or failed with "Try again". Leaving the page while it
  runs warns.

## 6. Tasks

1. Spike §2 (teacher, manual) and R1 prototype.
2. Backend: migration, settings, publish endpoints, sending; tests with a fake webhook (allowlist, redirect,
   timeout, limits, archived, foreign course, URL never in responses or logs).
3. Teacher app: PDF rendering and upload.
4. Teacher app: settings, publish dialog, end checkbox, i18n.
5. Docs: flow setup guide, `api-contract.md`, `deployment.md`.

## 7. Operations

- Flows belong to a person: add a co-owner.
- A flow not triggered for 90 days might be turned off (owners with premium licences excepted); the owner is notified and can turn
  it back on. New school year: new channels, new flows, new URLs.
- A published PDF is a copy: later edits need a new publish, and deleting it happens in Teams.

## Sources

- https://learn.microsoft.com/en-us/connectors/teams/
- https://learn.microsoft.com/en-us/connectors/sharepointonline/
- https://learn.microsoft.com/en-us/power-automate/limits-and-config
- https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook
- https://u8manual.uberspace.de/first_u7/
