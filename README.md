# Hardcover Executor app

An [Executor](https://executor.sh) app for your [Hardcover](https://hardcover.app) reading: agent
tools to read your library and stats, search the catalog, and, with your approval for every
call, update progress, status, ratings and your Want to Read shelf. It also has a small
read-only dashboard page.

## Layout

- `app/`: the Executor app, uploaded as-is
  - `index.ts`: the `Hardcover` provider (personal API token) and the tools
  - `hardcover.ts`: GraphQL documents, response types and pure helpers (progress, stats, write checks, error parsing); no imports
  - `schema.ts`: tool input and output schemas, shared with the UI
  - `ui/`: React dashboard (currently reading, this year's stats, recently finished); read-only
- `scripts/validate-graphql.mjs`: validates every document against Hardcover's published schema and allows only the approved mutations
- `test/`: unit tests

## Tools

Read tools (no approval):

| Tool               | What it returns                                                                         |
| ------------------ | --------------------------------------------------------------------------------------- |
| `currentlyReading` | Status 2 books: cover, authors, pages, progress (pages and %), start date               |
| `library`          | Books with one status (`want_to_read` … `did_not_finish`), paged with `limit`/`offset`  |
| `recentlyFinished` | Finished reads by `finished_at` desc, optional `since` date                             |
| `readingStats`     | Count per status; for a year: books finished, pages read, average rating                |
| `findInLibrary`    | Title search within your own library (case-, accent- and space-insensitive)             |
| `searchBooks`      | Hardcover catalog search; marks books already in your library with userBookId + status |

Write tools (each call needs your approval in Executor):

| Tool              | Input (in the order the approval prompt shows it)                  | Change                                                |
| ----------------- | ------------------------------------------------------------------ | ----------------------------------------------------- |
| `updateProgress`  | `userBookId`, `bookTitle`, `page` or `seconds`, `confirmFinish`    | Progress on the open read                             |
| `setStatus`       | `userBookId`, `bookTitle`, `status`                                | want_to_read, currently_reading, read, paused, did_not_finish |
| `rateBook`        | `userBookId`, `bookTitle`, `rating`                                | Rating, 0.5–5 in steps of 0.5                         |
| `addToWantToRead` | `bookId`, `bookTitle`                                              | Adds a catalog book with status Want to Read          |

### How approval works

Executor's approval prompt is fixed: `Approve hardcover.<tool>?` followed by the call's arguments
as JSON. So the arguments are written to read as the change itself: the id, then the book's
title, then the new value in plain terms. Before writing, each tool re-reads the entry and
**refuses unless `bookTitle` is that id's real title** (case, accents and whitespace ignored), so
an approved prompt can't describe a different book than the one that changes. Other checks:

- `updateProgress` refuses a page past the edition's last page. Saving the last page finishes the
  read and marks the book Read in Hardcover, so it requires `confirmFinish: true`.
  `confirmFinish` is refused on any other page.
- `setStatus` leaves Hardcover to start and finish reads (status `currently_reading` on a finished
  book starts a re-read). It writes nothing when the status is already set.
- `addToWantToRead` refuses a book already in your library and says its current status.
- A non-null `error` in a mutation's result is reported as a failure.

Ids and titles should always come from the read tools. Writes never pick a book from a title alone.

## Connecting

Create a token at Hardcover → Account settings → Hardcover API
(<https://hardcover.app/account/api>) → New API Key with these scopes:

| Scope           | Used by                                                                    |
| --------------- | -------------------------------------------------------------------------- |
| `read:me`       | Every tool (finds your user) and the account check                         |
| `read:library`  | Library, progress, stats and the lookups before each write                 |
| `read:catalog`  | `searchBooks`, `addToWantToRead`, and nested book/author/cover fields      |
| `write:library` | `updateProgress`, `setStatus`, `rateBook`, `addToWantToRead`               |

Paste it (without `Bearer `) into Executor's account form for this app. Without `write:library`
the read tools still work, and the write tools fail with a message naming the missing scope.

## Notes on Hardcover's API

- Hardcover refuses `_ilike` (403 "ilike and related operations are not permitted on this
  server"). So `findInLibrary` scans the library's titles in pages of 1,000 (20 s budget), then
  fetches full rows for the matches with `id: { _in: … }`.
- `user_book_reads` returns at most 1,000 rows, so stats page with `offset`.
- Error messages include Hardcover's `error`, `error_description`, `scope` and `errors`,
  sanitized and capped in length. They never include the token, headers or the raw body.

## Checks

```sh
npm install --no-package-lock            # graphql, for the validator
(cd app && npm install --no-package-lock) # apps, react and types, for the type check
npm run typecheck
npm run validate:graphql
npm test
```

## Deploy (local Executor)

```sh
executor apps commit --app <app-id> --files ./app --expected <last-commit> --message "..."
executor apps deploy --app <app-id> --commit <new-commit>
```
