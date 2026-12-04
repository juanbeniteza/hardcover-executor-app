import { test } from "node:test";
import assert from "node:assert/strict";
import {
  authorsOf,
  bookSummary,
  classifyResponse,
  currentRead,
  failureMessage,
  ilikePattern,
  isIsoDate,
  progressFor,
  statusCounts,
  statusIdFromKey,
  statusKeyFromId,
  statusLabelFromId,
  totalPages,
  yearRange,
  yearStats,
  type RawFinishedRead,
  type RawUserBook,
} from "../app/hardcover.ts";

const book = (over: Partial<RawUserBook["book"]> = {}): RawUserBook["book"] => ({
  id: 10,
  title: "Piranesi",
  slug: "piranesi",
  pages: 272,
  image: { url: "https://assets.hardcover.app/piranesi.jpg" },
  contributions: [
    { contribution: null, author: { name: "Susanna Clarke" } },
    { contribution: "Narrator", author: { name: "Chiwetel Ejiofor" } },
  ],
  ...over,
});

test("status mapping covers every Hardcover status both ways", () => {
  const pairs: Array<[number, string, string]> = [
    [1, "want_to_read", "Want to Read"],
    [2, "currently_reading", "Currently Reading"],
    [3, "read", "Read"],
    [4, "paused", "Paused"],
    [5, "did_not_finish", "Did Not Finish"],
    [6, "ignored", "Ignored"],
  ];
  for (const [id, key, label] of pairs) {
    assert.equal(statusKeyFromId(id), key);
    assert.equal(statusIdFromKey(key), id);
    assert.equal(statusLabelFromId(id), label);
  }
  assert.equal(statusKeyFromId(99), "unknown");
  assert.equal(statusIdFromKey("reading"), undefined);
});

test("authors skip narrators and other roles when an author is listed", () => {
  assert.deepEqual(authorsOf(book()), ["Susanna Clarke"]);
  assert.deepEqual(
    authorsOf(book({ contributions: [{ contribution: "Translator", author: { name: "A" } }] })),
    ["A"],
  );
  assert.deepEqual(authorsOf(book({ contributions: null })), []);
});

test("bookSummary builds a hardcover.app URL and leaves out a missing cover", () => {
  assert.deepEqual(bookSummary({ id: 1, book: book({ image: null }) }), {
    userBookId: 1,
    bookId: 10,
    title: "Piranesi",
    authors: ["Susanna Clarke"],
    url: "https://hardcover.app/books/piranesi",
  });
});

test("page count prefers the read's edition, then the library edition, then the book", () => {
  const ub = { edition: { pages: 300 }, book: { pages: 272 } };
  assert.equal(totalPages({ edition: { pages: 320 } }, ub), 320);
  assert.equal(totalPages({ edition: null }, ub), 300);
  assert.equal(totalPages(undefined, { edition: { pages: 0 }, book: { pages: 272 } }), 272);
  assert.equal(totalPages(undefined, { edition: null, book: { pages: null } }), undefined);
});

test("currentRead picks the open read over newer finished ones", () => {
  const reads = [
    { id: 3, finished_at: "2026-01-01" },
    { id: 2, finished_at: null, started_at: "2026-02-01" },
  ];
  assert.equal(currentRead(reads)?.id, 2);
  assert.equal(currentRead([{ id: 5, finished_at: "2025-01-01" }])?.id, 5);
  assert.equal(currentRead(null), undefined);
});

test("progress from pages over the read's edition pages", () => {
  const p = progressFor({
    book: book(),
    edition: { pages: 300 },
    user_book_reads: [{ started_at: "2026-11-20", finished_at: null, progress_pages: 100, edition: { pages: 400 } }],
  });
  assert.deepEqual(p, { pages: 400, progressPages: 100, progressPercent: 25, startedAt: "2026-11-20" });
});

test("progress falls back to library edition, then audiobook seconds, then Hardcover's percent", () => {
  assert.equal(
    progressFor({ book: book({ pages: null }), edition: { pages: 200 }, user_book_reads: [{ progress_pages: 50 }] })
      .progressPercent,
    25,
  );
  const audio = progressFor({
    book: book({ pages: null }),
    edition: { audio_seconds: 36000 },
    user_book_reads: [{ progress_seconds: 9000 }],
  });
  assert.equal(audio.progressPercent, 25);
  assert.equal(audio.audioSeconds, 36000);
  assert.equal(
    progressFor({ book: book({ pages: null }), edition: null, user_book_reads: [{ progress: "42.25" }] }).progressPercent,
    42.3,
  );
});

test("progress is clamped, rounded and empty with no reads", () => {
  assert.equal(
    progressFor({ book: book({ pages: 100 }), edition: null, user_book_reads: [{ progress_pages: 150 }] }).progressPercent,
    100,
  );
  assert.equal(
    progressFor({ book: book({ pages: 3 }), edition: null, user_book_reads: [{ progress_pages: 1 }] }).progressPercent,
    33.3,
  );
  assert.deepEqual(progressFor({ book: book(), edition: null, user_book_reads: [] }), { pages: 272 });
});

test("statusCounts sums the aggregates and treats null as zero", () => {
  assert.deepEqual(
    statusCounts({
      id: 1,
      want_to_read: { aggregate: { count: 40 } },
      currently_reading: { aggregate: { count: 2 } },
      read: { aggregate: { count: 120 } },
      paused: { aggregate: null },
      did_not_finish: { aggregate: { count: 3 } },
    }),
    { wantToRead: 40, currentlyReading: 2, read: 120, paused: 0, didNotFinish: 3, total: 165 },
  );
});

const finished = (
  userBookId: number,
  rating: number | string | null,
  pages: { read?: number | null; edition?: number | null; book?: number | null },
): RawFinishedRead => ({
  finished_at: "2026-05-01",
  edition: pages.read === undefined ? null : { pages: pages.read },
  user_book: {
    id: userBookId,
    status_id: 3,
    rating,
    edition: pages.edition === undefined ? null : { pages: pages.edition },
    book: book({ id: userBookId * 10, pages: pages.book ?? null }),
  },
});

test("yearStats counts distinct books, pages per read and averages ratings once per book", () => {
  const stats = yearStats([
    finished(1, 4.5, { read: 300 }),
    finished(1, 4.5, { edition: 280 }), // re-read: pages count again, book counts once
    finished(2, "3", { book: 200 }), // numeric returned as a string
    finished(3, null, {}), // no rating, no page count
  ]);
  assert.deepEqual(stats, {
    booksFinished: 3,
    readsFinished: 4,
    pagesRead: 780,
    readsWithoutPageCount: 1,
    averageRating: 3.75,
    ratedBooks: 2,
  });
});

test("yearStats of no reads has no average", () => {
  assert.deepEqual(yearStats([]), {
    booksFinished: 0,
    readsFinished: 0,
    pagesRead: 0,
    readsWithoutPageCount: 0,
    ratedBooks: 0,
  });
});

test("date and search helpers", () => {
  assert.equal(isIsoDate("2026-02-28"), true);
  assert.equal(isIsoDate("2026-02-30"), false);
  assert.equal(isIsoDate("2026-2-3"), false);
  assert.deepEqual(yearRange(2026), { since: "2026-01-01", until: "2026-12-31" });
  assert.equal(ilikePattern("  dune "), "%dune%");
  assert.equal(ilikePattern("100%_a\\b"), "%100\\%\\_a\\\\b%");
});

test("classifyResponse maps Hardcover failures", () => {
  assert.equal(classifyResponse(200, { data: { me: [] } }), undefined);
  assert.deepEqual(classifyResponse(401, undefined), { kind: "unauthorized" });
  assert.deepEqual(classifyResponse(403, { error: "insufficient_scope", scope: "read:library" }), {
    kind: "insufficient_scope",
    scope: "read:library",
  });
  assert.deepEqual(
    classifyResponse(403, { errors: [{ message: "denied", extensions: { code: "insufficient_scope", scope: "read:me" } }] }),
    { kind: "insufficient_scope", scope: "read:me" },
  );
  assert.deepEqual(classifyResponse(403, { error: "request_exceeds_capacity" }), { kind: "over_capacity" });
  assert.deepEqual(classifyResponse(403, { error: "forbidden" }), { kind: "rejected", status: 403 });
  assert.deepEqual(classifyResponse(429, {}), { kind: "rate_limited" });
  assert.deepEqual(classifyResponse(502, undefined), { kind: "unavailable", status: 502 });
  assert.deepEqual(classifyResponse(200, { errors: [{ message: "field 'x' not found" }] }), {
    kind: "graphql",
    message: "field 'x' not found",
  });
  assert.deepEqual(classifyResponse(200, { errors: [{ message: "Could not verify JWT: JWTExpired" }] }), {
    kind: "unauthorized",
  });
});

test("failure messages name the missing scope", () => {
  const msg = failureMessage({ kind: "insufficient_scope", scope: "read:library" });
  assert.match(msg, /"read:library" scope/);
  assert.match(failureMessage({ kind: "unauthorized" }), /hardcover\.app\/account\/api/);
});
