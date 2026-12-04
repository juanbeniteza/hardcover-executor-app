# Hardcover Executor app

A read-only [Executor](https://executor.sh) app for your [Hardcover](https://hardcover.app) reading:
agent tools plus a small dashboard page. It never changes Hardcover data: every request is a
GraphQL `query`, and the token only needs read scopes.

## Layout

- `app/` – the Executor app, uploaded as-is
  - `index.ts` – `Hardcover` provider (personal API token) and the tools
  - `hardcover.ts` – GraphQL documents, response types and pure mapping/progress/stats helpers (no imports)
  - `schema.ts` – tool output schemas shared with the UI
  - `ui/` – React dashboard: currently reading, this year's stats, recently finished
- `scripts/validate-graphql.mjs` – validates every document against Hardcover's published schema
- `test/` – unit tests for status mapping, progress, stats and error classification

## Tools

| Tool               | What it returns                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------- |
| `currentlyReading` | Status 2 books: cover, authors, pages, progress (pages and %), start date                 |
| `library`          | Books with one status (`want_to_read` … `did_not_finish`), paged with `limit`/`offset`    |
| `recentlyFinished` | Finished reads by `finished_at` desc, optional `since` date                               |
| `readingStats`     | Count per status; for a year: books finished, pages read, average rating                  |
| `findInLibrary`    | Title search within your own library: pages id + title, matches case/accent-insensitively |

Hardcover refuses `_ilike` (403 "ilike and related operations are not permitted on this
server"), so `findInLibrary` scans the library's titles in pages of 1,000 (20 s budget) and then
fetches full rows for the matches with `id: { _in: … }`.

## Connecting

Create a token at Hardcover → Account settings → Hardcover API
(<https://hardcover.app/account/api>) → New API Key with **`read:me`, `read:library` and
`read:catalog`**, then paste it (without `Bearer `) into Executor's account form for this app.
`read:catalog` covers the nested book, edition, image and author fields; Hardcover documents
scopes per root field, so it may not be strictly needed, but it's read-only public catalog data.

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
