import { test } from "node:test";
import assert from "node:assert/strict";
import {
  WriteRefused,
  assertTitle,
  classifyResponse,
  failureMessage,
  mutationError,
  parseSearchResults,
  planProgress,
  planStatus,
  titlesMatch,
  validateId,
  validateRating,
  type WriteEntry,
} from "../app/hardcover.ts";
import {
  AddToWantToReadFields,
  AddToWantToReadInput,
  RateBookFields,
  RateBookInput,
  SetStatusFields,
  UpdateProgressFields,
  UpdateProgressInput,
} from "../app/schema.ts";

const entry = (over: Partial<WriteEntry> = {}): WriteEntry => ({
  id: 501,
  status_id: 2,
  rating: null,
  book: { id: 77, title: "The Picture of Dorian Gray", pages: 254 },
  edition: { pages: 280 },
  user_book_reads: [
    { id: 9001, started_at: "2026-11-13", edition_id: 333, progress_pages: 98, edition: { pages: 305 } },
  ],
  ...over,
});

const refused = (fn: () => unknown, pattern: RegExp) =>
  assert.throws(fn, (e: unknown) => e instanceof WriteRefused && pattern.test((e as Error).message));

// --- Approval prompt: the arguments Executor shows, in order --------------------

test("write inputs put the id first, then bookTitle, then the change", () => {
  assert.deepEqual(Object.keys(UpdateProgressFields), ["userBookId", "bookTitle", "page", "seconds", "confirmFinish"]);
  assert.deepEqual(Object.keys(SetStatusFields), ["userBookId", "bookTitle", "status"]);
  assert.deepEqual(Object.keys(RateBookFields), ["userBookId", "bookTitle", "rating"]);
  assert.deepEqual(Object.keys(AddToWantToReadFields), ["bookId", "bookTitle"]);
});

test("write inputs require a non-empty bookTitle", () => {
  assert.throws(() => RateBookInput.parse({ userBookId: 1, rating: 4 }));
  assert.throws(() => RateBookInput.parse({ userBookId: 1, bookTitle: "", rating: 4 }));
  assert.throws(() => AddToWantToReadInput.parse({ bookId: 1 }));
  assert.deepEqual(UpdateProgressInput.parse({ userBookId: 1, bookTitle: "Dune", page: 10 }), {
    userBookId: 1,
    bookTitle: "Dune",
    page: 10,
  });
});

// --- Title check ---------------------------------------------------------------

test("bookTitle must be the id's real title, ignoring case, accents and spacing", () => {
  assert.equal(titlesMatch("the picture of  dorian GRAY ", "The Picture of Dorian Gray"), true);
  assert.equal(titlesMatch("Cien años de soledad", "Cien Anos de Soledad"), true);
  assert.equal(titlesMatch("Dorian Gray", "The Picture of Dorian Gray"), false);
  assert.equal(titlesMatch("   ", "   "), false);
  assert.equal(titlesMatch("x", null), false);
  refused(
    () => assertTitle("Dune", "The Picture of Dorian Gray", "userBookId 501"),
    /bookTitle "Dune" does not match userBookId 501, which is "The Picture of Dorian Gray"\. Nothing was changed/,
  );
});

// --- Input validation -----------------------------------------------------------

test("ratings are 0.5 to 5 in half steps", () => {
  for (const ok of [0.5, 1, 3.5, 5]) assert.equal(validateRating(ok), ok);
  for (const bad of [0, 5.5, 4.25, -1, Number.NaN]) refused(() => validateRating(bad), /0\.5 to 5 in steps of 0\.5/);
});

test("ids must be positive whole numbers", () => {
  assert.equal(validateId("userBookId", 5), 5);
  for (const bad of [0, -3, 1.5]) refused(() => validateId("userBookId", bad), /userBookId must be a positive whole number/);
});

// --- Progress -------------------------------------------------------------------

test("progress plan states the change and keeps the read's start date and edition", () => {
  const plan = planProgress(entry(), { page: 120 });
  assert.deepEqual(plan, {
    readId: 9001,
    object: { progress_pages: 120, started_at: "2026-11-13", edition_id: 333 },
    unit: "page",
    value: 120,
    total: 305,
    finishes: false,
    summary: "Set progress on 'The Picture of Dorian Gray' to page 120 of 305.",
  });
});

test("progress past the edition's last page is refused", () => {
  refused(() => planProgress(entry(), { page: 306 }), /page 306 is past the end of 'The Picture of Dorian Gray', which has 305 pages/);
});

test("the last page needs confirmFinish, and confirmFinish is only for the last page", () => {
  refused(() => planProgress(entry(), { page: 305 }), /finishes the read and marks the book Read.*confirmFinish: true/);
  const plan = planProgress(entry(), { page: 305, confirmFinish: true });
  assert.equal(plan.finishes, true);
  assert.equal(plan.summary, "Set progress on 'The Picture of Dorian Gray' to page 305 of 305 (finishes the read and marks it Read).");
  refused(() => planProgress(entry(), { page: 200, confirmFinish: true }), /confirmFinish is only for the last page \(305\)/);
});

test("progress needs exactly one of page or seconds, and an open read", () => {
  refused(() => planProgress(entry(), {}), /exactly one of page/);
  refused(() => planProgress(entry(), { page: 1, seconds: 2 }), /exactly one of page/);
  refused(() => planProgress(entry(), { page: -1 }), /whole number of 0 or more/);
  // Optional inputs may arrive as null from agents; null means absent.
  assert.equal(planProgress(entry(), { page: 120, seconds: null, confirmFinish: null }).value, 120);
  refused(() => planProgress(entry(), { page: null, seconds: null }), /exactly one of page/);
  refused(() => planProgress(entry({ user_book_reads: [] }), { page: 5 }), /no open read.*currently_reading first/);
});

test("audiobook progress uses seconds and the edition's length", () => {
  const audio = entry({
    edition: { audio_seconds: 36000 },
    user_book_reads: [{ id: 1, started_at: null, edition_id: null, edition: null }],
  });
  const plan = planProgress(audio, { seconds: 9000 });
  assert.deepEqual(plan.object, { progress_seconds: 9000 });
  assert.equal(plan.summary, "Set progress on 'The Picture of Dorian Gray' to 2h 30m of 10h 00m.");
  refused(() => planProgress(audio, { seconds: 36001 }), /past the end/);
});

test("unknown page count: progress is allowed and never claims to finish", () => {
  const plan = planProgress(
    entry({ book: { id: 1, title: "Zine", pages: null }, edition: null, user_book_reads: [{ id: 2 }] }),
    { page: 40 },
  );
  assert.equal(plan.finishes, false);
  assert.equal(plan.summary, "Set progress on 'Zine' to page 40.");
});

// --- Status ---------------------------------------------------------------------

test("status plan maps readable statuses and skips no-op changes", () => {
  assert.deepEqual(planStatus(entry(), "read"), {
    statusId: 3,
    summary: "Change 'The Picture of Dorian Gray' from Currently Reading to Read.",
  });
  assert.equal(planStatus(entry(), "currently_reading"), undefined);
  refused(() => planStatus(entry(), "ignored"), /Unknown status "ignored"/);
  refused(() => planStatus(entry(), "reading"), /Use one of: want_to_read, currently_reading, read, paused, did_not_finish/);
});

// --- Mutation results -----------------------------------------------------------

test("a mutation's error field is a failure; null error is success", () => {
  assert.equal(mutationError("update_user_book", { update_user_book: { error: null, id: 1 } }), undefined);
  assert.equal(
    mutationError("update_user_book_read", { update_user_book_read: { error: "Read not found", id: null } }),
    "Hardcover refused update_user_book_read: Read not found",
  );
  assert.equal(
    mutationError("insert_user_book", { insert_user_book: null }),
    "Hardcover returned no result for insert_user_book; nothing is known to have changed.",
  );
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl";
  const msg = mutationError("update_user_book", { update_user_book: { error: `bad Bearer ${jwt}` } });
  assert.ok(msg !== undefined && !msg.includes(jwt), msg);
});

test("a token without write:library gets a clear message naming the scope", () => {
  const failure = classifyResponse(403, { error: "insufficient_scope", scope: "write:library" });
  assert.equal(failure?.kind, "insufficient_scope");
  assert.match(failureMessage(failure!), /missing the "write:library" scope/);
});

// --- Catalog search -------------------------------------------------------------

test("search results parse Typesense hits and skip junk", () => {
  const results = {
    found: 2,
    hits: [
      {
        document: {
          id: "380672",
          title: "Piranesi",
          author_names: ["Susanna Clarke"],
          release_year: 2020,
          pages: 272,
          slug: "piranesi",
          image: { url: "https://assets.hardcover.app/p.jpg" },
          users_count: 9000,
        },
      },
      { document: { id: "x", title: "bad id" } },
      { nothing: true },
      { document: { id: 12, title: "", author_names: "not an array" } },
    ],
  };
  const expected = [
    {
      bookId: 380672,
      title: "Piranesi",
      authors: ["Susanna Clarke"],
      releaseYear: 2020,
      pages: 272,
      coverUrl: "https://assets.hardcover.app/p.jpg",
      url: "https://hardcover.app/books/piranesi",
      usersCount: 9000,
    },
    { bookId: 12, title: "Untitled", authors: [] },
  ];
  assert.deepEqual(parseSearchResults(results), expected);
  assert.deepEqual(parseSearchResults(JSON.stringify(results)), expected);
  assert.deepEqual(parseSearchResults(null), []);
  assert.deepEqual(parseSearchResults("not json"), []);
});
