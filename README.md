# Ycode

Ycode is a Pi extension that separates planning and review from repository work. Pi’s current model acts as Main. You choose a Worker model to read files, edit code, and run tests.

## Roles

| Role       | Job                                                                                                  |
| ---------- | ---------------------------------------------------------------------------------------------------- |
| Main       | Assigns one task at a time and reviews the answer, changes, and check results.                       |
| Worker     | Reads and edits files, runs authorized commands, and returns its answer through `finish_task`.       |
| Decision   | Optional classifier for Worker tools. Ranks files, source excerpts, references, and error locations. |
| Summarizer | Summarizes older conversation history during compaction or when you request a branch summary.        |

### Optional role .MD files

Put these files directly in `Project/`, the folder where you run `pi`:

- `Project/MAIN.MD` tells Main how to plan and review work.
- `Project/WORKER.MD` tells Worker how to write and test code.
- `Project/SUMMARIZER.MD` tells Summarizer what to keep in summaries.

## Example: build a custom CRM

**Project goal:** Build a CRM where each sales team can manage customer records, track deals, and schedule follow-ups without exposing its data to other teams.

**Stack:**

- **Backend:** Go with Gin for HTTP endpoints and GORM for PostgreSQL queries and transactions.
- **Frontend:** React with TypeScript. Zod validates forms and API responses. TanStack Query manages server data, TanStack Table renders record lists, and Zustand stores local UI state such as selected filters.
- **UI:** Tailwind CSS handles layout. A shared MUI theme defines component colors, typography, and spacing.

**Core features:** Team sign-in and roles, company and contact records, lead intake and assignment, search and filtering, a deal pipeline, activity history, follow-up tasks, and sales reports.

```text
CRM
|-- M1  Team accounts
|   |-- T1  Add sign-in, team roles, and PostgreSQL migrations.
|   `-- T2  Build team-scoped company endpoints and a React company list (needs T1).
|-- M2  Contacts and leads (needs M1)
|   `-- T3  Add contact records, lead intake, owner assignment, search, and filters.
|-- M3  Sales pipeline and activities (needs M2)
|   |-- T4  Convert a lead into a deal and save its audit event in one transaction.
|   |-- T5  Build the deal board and sales reports by stage and owner (needs T4).
|   `-- T6  Add notes, activity history, and follow-up tasks to deal records (needs T4).
`-- M4  Release (needs M3)
    |-- T7  Deploy the API and frontend to staging and test PostgreSQL restore.
    `-- T8  Verify the release on a fresh installation (needs T1 through T7).
```

## Install

```sh
pi install git:github.com/Redrrx/Ycode
pi
```

## Commands

Select a Worker model before your first task. `/effort high` sets Main’s thinking level for this session. Pi’s built-in `/thinking` also works after unloading Ycode. Worker and Summarizer use their model’s default effort unless you set a role override. Roles can use your existing Pi provider login.

| Command                  | What it does                                                                  |
| ------------------------ | ----------------------------------------------------------------------------- |
| `/login`                 | Sign in to a provider in Pi.                                                  |
| `/model`                 | Select Main.                                                                  |
| `/model worker`          | Select the model that reads files, edits code, and runs commands.             |
| `/worker`, `/summarizer` | Show the selected model, current effort, and supported effort levels.         |
| `/effort`                | Pick the thinking level for Pi’s current Main model.                          |
| `/effort <level> [role]` | Set Main’s session effort (default) or a `worker` or `summarizer` override.   |
| `/model summarizer`      | Select the model for compaction and branch summaries.                         |
| `/model decision`        | Select a classifier or disable Decision.                                      |
| `/login <role>`          | Set a separate OpenRouter key for `worker`, `summarizer`, or `decision`.      |
| `/model <role> skills`   | Select skills for the current `main`, `worker`, or `summarizer` model.        |
| `/tasks`                 | List task revisions and blockers. Select a task to inspect its check results. |
| `/activity`              | Inspect tool calls and results.                                               |
| `/cost last`             | Show token usage and cost by role for the last completed request.             |
| `/usage`                 | Show session token usage and cost by role.                                    |
| `/ycodedebug`            | Toggle Pi’s detailed usage footer.                                            |
| `/unload ycode`          | Reload Pi without Ycode’s commands, tools, providers, or UI.                  |
| `/reload`                | Reload Pi extensions. Use this to enable Ycode after unloading it.            |

## Local storage

Ycode saves role settings, project databases, Worker results, and activity exports in `~/.pi/agent/ycode/` by default. If you set `PI_CODING_AGENT_DIR`, Ycode uses the `ycode/` folder inside that directory.
