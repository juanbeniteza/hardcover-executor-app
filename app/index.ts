import {
  ProviderError,
  bearer,
  defineApp,
  defineProvider,
  mutation,
  number,
  object,
  query,
  router,
  secrets,
  string,
  type MutationContext,
  type QueryContext,
} from "apps";
import { always } from "apps/operations/approval";
import {
  ADD_TO_WANT_TO_READ_MUTATION,
  BOOK_FOR_ADD_QUERY,
  LIBRARY_ENTRIES_FOR_BOOKS_QUERY,
  SEARCH_BOOKS_QUERY,
  SET_RATING_MUTATION,
  SET_STATUS_MUTATION,
  UPDATE_PROGRESS_MUTATION,
  USER_BOOK_FOR_WRITE_QUERY,
  WriteRefused,
  assertTitle,
  mutationError,
  parseSearchResults,
  sanitize,
  planProgress,
  planStatus,
  validateId,
  validateRating,
  type WriteEntry,
  CURRENTLY_READING_QUERY,
  FINISHED_READS_QUERY,
  HARDCOVER_GRAPHQL_URL,
  HARDCOVER_USER_AGENT,
  LIBRARY_QUERY,
  LIBRARY_STATUS_KEYS,
  LIBRARY_TITLES_QUERY,
  MAX_TITLE_SCAN_PAGES,
  MAX_ROWS_PER_PAGE,
  MAX_STATS_PAGES,
  ME_QUERY,
  TITLE_SCAN_BUDGET_MS,
  TITLE_SCAN_PAGE_SIZE,
  USER_BOOKS_BY_ID_QUERY,
  STATUS_COUNTS_QUERY,
  bookSummary,
  classifyResponse,
  compact,
  failureMessage,
  isIsoDate,
  matchTitles,
  normalizeTitle,
  progressFor,
  statusCounts,
  statusIdFromKey,
  statusKeyFromId,
  statusLabelFromId,
  toNumber,
  totalPages,
  yearRange,
  yearStats,
  type HardcoverFailure,
  type RawFinishedRead,
  type RawStatusCounts,
  type RawUserBook,
} from "./hardcover.js";
import {
  AddToWantToReadInput,
  RateBookInput,
  SearchBooks,
  SetStatusInput,
  UpdateProgressInput,
  WriteResult,
  CurrentlyReading,
  FindInLibrary,
  Library,
  ReadingStats,
  RecentlyFinished,
} from "./schema.js";

// ---------------------------------------------------------------------------
// Provider. Its name, label, fields and `request` are its identity: changing
// them later forces users to reconnect. Help text can change freely.

const hardcover = defineProvider({
  name: "Hardcover",
  hosts: ["api.hardcover.app"],
  auth: {
    apiKey: secrets({
      label: "API token",
      fields: object({
        token: string({
          minLength: 1,
          title: "API token",
          description: `
            In Hardcover open **Account settings → Hardcover API**
            ([hardcover.app/account/api](https://hardcover.app/account/api)) and choose **New API Key**.
            Grant the scopes this app uses: \`read:me\`, \`read:library\`, \`read:catalog\` (book search)
            and \`write:library\` (progress, status, rating and Want to Read). Every write tool asks for your
            approval in Executor before it changes anything; without \`write:library\` the read tools still work.
            Set an expiration you're comfortable renewing. Paste the token **without** the \`Bearer \` prefix.
          `,
        }),
      }),
      request: ({ token }) => bearer(token),
    }),
  },
  async health({ account, fetch, signal }) {
    const response = await fetch(HARDCOVER_GRAPHQL_URL, {
      method: "POST",
      signal,
      headers: {
        ...account.headers(),
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": HARDCOVER_USER_AGENT,
      },
      body: JSON.stringify({ query: ME_QUERY }),
    });
    const body = await readBody(response);
    const failure = classifyResponse(response.status, body);
    if (failure !== undefined) {
      if (failure.kind === "insufficient_scope") throw new Error(failureMessage(failure));
      throw toError(failure);
    }
    const me = firstMe<{ id: number; username?: string | null }>(body);
    const username = typeof me.username === "string" && me.username !== "" ? me.username : undefined;
    return {
      accountInfo: {
        externalId: String(me.id),
        ...(username === undefined ? {} : { username }),
      },
    };
  },
});

const requirements = { user: { accounts: { hardcover } } };
type Context = QueryContext<typeof requirements>;
type WriteContext = MutationContext<typeof requirements>;
/** What the request helpers need; both query and mutation contexts have it. */
type ApiContext = Pick<Context, "fetch" | "signal" | "user">;

// ---------------------------------------------------------------------------
// Request helpers

async function readBody(response: Response): Promise<unknown> {
  const raw = await response.text();
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    // A short non-JSON body is usually a bare error code; failureDetail sanitizes it.
    return raw.length <= 200 ? raw : undefined;
  }
}

function toError(failure: HardcoverFailure): Error {
  switch (failure.kind) {
    case "unauthorized":
      return new ProviderError({ reason: "unauthorized", status: 401 });
    case "rate_limited":
      return new ProviderError({ reason: "rate_limited", status: 429 });
    case "unavailable":
      return new ProviderError({ reason: "unavailable", status: failure.status });
    default:
      return new Error(failureMessage(failure));
  }
}

function firstMe<T>(body: unknown): T {
  const me = (body as { data?: { me?: unknown } }).data?.me;
  const first = Array.isArray(me) ? me[0] : me;
  if (first === undefined || first === null) throw new Error("Hardcover returned no user for this token.");
  return first as T;
}

async function graphql<T>(ctx: ApiContext, document: string, variables: Record<string, unknown> = {}): Promise<T> {
  const account = ctx.user.accounts.hardcover;
  const response = await ctx.fetch(HARDCOVER_GRAPHQL_URL, {
    method: "POST",
    signal: ctx.signal,
    headers: {
      ...account.headers(),
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": HARDCOVER_USER_AGENT,
    },
    body: JSON.stringify({ query: document, variables }),
  });
  const body = await readBody(response);
  const failure = classifyResponse(response.status, body);
  if (failure !== undefined) throw toError(failure);
  return (body as { data: T }).data;
}

async function me<T>(ctx: ApiContext, document: string, variables?: Record<string, unknown>): Promise<T> {
  return firstMe<T>({ data: await graphql<{ me: unknown }>(ctx, document, variables) });
}

function libraryBook(userBook: RawUserBook) {
  return compact({
    ...bookSummary(userBook),
    status: statusKeyFromId(userBook.status_id),
    statusLabel: statusLabelFromId(userBook.status_id),
    rating: toNumber(userBook.rating),
    dateAdded: userBook.date_added ?? undefined,
    firstReadDate: userBook.first_read_date ?? undefined,
    lastReadDate: userBook.last_read_date ?? undefined,
    readCount: userBook.read_count ?? undefined,
  });
}

function intInRange(name: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max)
    throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  return value;
}

function currentYear(): number {
  return new Date().getUTCFullYear();
}

// ---------------------------------------------------------------------------
// Tools (all read-only queries)

export const currentlyReading = query(
  {
    title: "Currently reading",
    description:
      "List the books on your Hardcover 'Currently Reading' shelf with cover, authors, page count, current progress (pages and percent) and the date you started.",
    input: object({
      limit: number({ description: "Maximum books to return, 1–100 (default 50)" }).default(50),
    }),
    output: CurrentlyReading,
  },
  async (ctx: Context, { limit }) => {
    const user = await me<{ user_books: RawUserBook[] }>(ctx, CURRENTLY_READING_QUERY, {
      limit: intInRange("limit", limit, 1, 100),
    });
    return {
      books: user.user_books.map((userBook) => compact({ ...bookSummary(userBook), ...progressFor(userBook) })),
    };
  },
);

export const library = query(
  {
    title: "Library by status",
    description:
      "List books in your Hardcover library with one reading status (want_to_read, currently_reading, read, paused or did_not_finish), newest additions first. Returns title, authors, your rating, date added and last read date. Page with limit and offset.",
    input: object({
      status: string({
        description: "One of: want_to_read, currently_reading, read, paused, did_not_finish",
      }),
      limit: number({ description: "Books per page, 1–100 (default 25)" }).default(25),
      offset: number({ description: "Books to skip (default 0)" }).default(0),
    }),
    output: Library,
  },
  async (ctx: Context, { status, limit, offset }) => {
    const key = status.trim().toLowerCase();
    const statusId = (LIBRARY_STATUS_KEYS as readonly string[]).includes(key) ? statusIdFromKey(key) : undefined;
    if (statusId === undefined)
      throw new Error(`Unknown status "${status}". Use one of: ${LIBRARY_STATUS_KEYS.join(", ")}.`);
    const pageSize = intInRange("limit", limit, 1, 100);
    const skip = intInRange("offset", offset, 0, 1_000_000);
    // Ask for one extra row to tell whether another page follows.
    const user = await me<{ user_books: RawUserBook[] }>(ctx, LIBRARY_QUERY, {
      statusId,
      limit: pageSize + 1,
      offset: skip,
    });
    return {
      status: key,
      limit: pageSize,
      offset: skip,
      hasMore: user.user_books.length > pageSize,
      books: user.user_books.slice(0, pageSize).map(libraryBook),
    };
  },
);

export const findInLibrary = query(
  {
    title: "Find in library",
    description:
      "Search your own Hardcover library by book title (case- and accent-insensitive substring match). Returns matching books, most recently added first, with reading status, rating and dates. Scans your library's titles, so large libraries take a few requests. Does not search the wider Hardcover catalog.",
    input: object({
      title: string({ minLength: 1, description: "Part of the book title, e.g. 'dune'" }),
      limit: number({ description: "Maximum results, 1–50 (default 20)" }).default(20),
    }),
    output: FindInLibrary,
  },
  async (ctx: Context, { title, limit }) => {
    const term = title.trim();
    if (normalizeTitle(term) === "") throw new Error("title must not be empty.");
    const max = intInRange("limit", limit, 1, 50);
    // Hardcover refuses _ilike, so scan id + title pages and match here.
    const started = Date.now();
    const matched: number[] = [];
    let scanned = 0;
    let complete = false;
    for (let page = 0; page < MAX_TITLE_SCAN_PAGES; page += 1) {
      if (page > 0 && Date.now() - started > TITLE_SCAN_BUDGET_MS) break;
      const user = await me<{ user_books: Array<{ id: number; book: { title?: string | null } | null }> }>(
        ctx,
        LIBRARY_TITLES_QUERY,
        { limit: TITLE_SCAN_PAGE_SIZE, offset: page * TITLE_SCAN_PAGE_SIZE },
      );
      scanned += user.user_books.length;
      for (const id of matchTitles(user.user_books, term)) if (!matched.includes(id)) matched.push(id);
      if (user.user_books.length < TITLE_SCAN_PAGE_SIZE) {
        complete = true;
        break;
      }
    }
    const totalMatches = matched.length;
    if (totalMatches === 0) return { query: term, totalMatches, scanned, complete, books: [] };
    // Details for every match (sorted by date added), then keep the first `limit`.
    const details = await me<{ user_books: RawUserBook[] }>(ctx, USER_BOOKS_BY_ID_QUERY, {
      ids: matched.slice(0, 200),
    });
    return {
      query: term,
      totalMatches,
      scanned,
      complete,
      books: details.user_books.slice(0, max).map(libraryBook),
    };
  },
);

async function finishedReads(
  ctx: Context,
  userId: number,
  since: string,
  until: string,
  limit: number,
  offset: number,
): Promise<RawFinishedRead[]> {
  const data = await graphql<{ user_book_reads: RawFinishedRead[] }>(ctx, FINISHED_READS_QUERY, {
    userId,
    since,
    until,
    limit,
    offset,
  });
  return data.user_book_reads;
}

export const recentlyFinished = query(
  {
    title: "Recently finished",
    description:
      "List your most recently finished reads on Hardcover, newest first, with title, authors, start and finish dates, page count and your rating. Optionally only reads finished on or after a date.",
    input: object({
      limit: number({ description: "Maximum reads, 1–100 (default 10)" }).default(10),
      since: string({ description: "Only reads finished on or after this date (YYYY-MM-DD)" }).optional(),
    }),
    output: RecentlyFinished,
  },
  async (ctx: Context, { limit, since }) => {
    if (since !== undefined && !isIsoDate(since)) throw new Error("since must be a date like 2026-01-31.");
    const pageSize = intInRange("limit", limit, 1, 100);
    const user = await me<{ id: number }>(ctx, ME_QUERY);
    const reads = await finishedReads(ctx, user.id, since ?? "0001-01-01", "9999-12-31", pageSize, 0);
    return compact({
      since,
      books: reads.map((read) =>
        compact({
          ...bookSummary(read.user_book),
          startedAt: read.started_at ?? undefined,
          finishedAt: read.finished_at ?? "",
          rating: toNumber(read.user_book.rating),
          pages: totalPages(read, read.user_book),
        }),
      ),
    });
  },
);

export const readingStats = query(
  {
    title: "Reading stats",
    description:
      "Summarize your Hardcover reading: how many books are in each status, and for one year (default: this year) the books finished, pages read (from the page counts of finished reads) and the average rating you gave those books.",
    input: object({
      year: number({ description: "Calendar year, e.g. 2026 (default: the current year)" }).optional(),
    }),
    output: ReadingStats,
  },
  async (ctx: Context, { year }) => {
    const y = intInRange("year", year ?? currentYear(), 1900, 2200);
    const counts = await me<RawStatusCounts>(ctx, STATUS_COUNTS_QUERY);
    const { since, until } = yearRange(y);
    const reads: RawFinishedRead[] = [];
    let truncated = true;
    for (let page = 0; page < MAX_STATS_PAGES; page += 1) {
      const batch = await finishedReads(ctx, counts.id, since, until, MAX_ROWS_PER_PAGE, page * MAX_ROWS_PER_PAGE);
      reads.push(...batch);
      if (batch.length < MAX_ROWS_PER_PAGE) {
        truncated = false;
        break;
      }
    }
    const username = typeof counts.username === "string" && counts.username !== "" ? counts.username : undefined;
    return compact({
      year: y,
      username,
      counts: statusCounts(counts),
      ...yearStats(reads),
      truncated,
    });
  },
);

// ---------------------------------------------------------------------------
// Catalog search (read-only)

export const searchBooks = query(
  {
    title: "Search books",
    description:
      "Search the Hardcover catalog for books by title, author, series or ISBN. Returns bookId, title, authors and year, and whether each is already in your library (with its userBookId and status). Use a result's bookId and exact title with addToWantToRead. Needs the read:catalog scope.",
    input: object({
      query: string({ minLength: 1, description: "Search text, e.g. 'piranesi' or 'susanna clarke'" }),
      limit: number({ description: "Maximum results, 1–25 (default 10)" }).default(10),
    }),
    output: SearchBooks,
  },
  async (ctx: Context, { query: text, limit }) => {
    const term = text.trim();
    if (term === "") throw new Error("query must not be empty.");
    const data = await graphql<{ search: { error?: string | null; results?: unknown } | null }>(ctx, SEARCH_BOOKS_QUERY, {
      query: term,
      perPage: intInRange("limit", limit, 1, 25),
    });
    if (data.search === null || data.search === undefined) throw new Error("Hardcover returned no search result.");
    if (typeof data.search.error === "string" && data.search.error !== "")
      throw new Error(`Hardcover search failed: ${sanitize(data.search.error)}`);
    const hits = parseSearchResults(data.search?.results);
    const owned = new Map<number, { userBookId: number; status: string }>();
    if (hits.length > 0) {
      const user = await me<{ user_books: Array<{ id: number; book_id: number; status_id: number }> }>(
        ctx,
        LIBRARY_ENTRIES_FOR_BOOKS_QUERY,
        { bookIds: hits.map((hit) => hit.bookId) },
      );
      for (const entry of user.user_books)
        owned.set(entry.book_id, { userBookId: entry.id, status: statusKeyFromId(entry.status_id) });
    }
    return {
      query: term,
      books: hits.map((hit) => compact({ ...hit, inLibrary: owned.get(hit.bookId) })),
    };
  },
);

// ---------------------------------------------------------------------------
// Writes. Each needs write:library and the user's approval in Executor, whose
// prompt shows the arguments: id, then bookTitle, then the change. Every tool
// re-reads the entry and refuses unless bookTitle is that id's real title.

const WRITE_NOTE =
  "Requires your approval in Executor and the write:library scope. Take userBookId and bookTitle together from currentlyReading, library, findInLibrary or searchBooks; the call is refused unless bookTitle matches.";

async function loadEntry(ctx: ApiContext, userBookId: number, bookTitle: string): Promise<WriteEntry> {
  const id = validateId("userBookId", userBookId);
  const user = await me<{ user_books: WriteEntry[] }>(ctx, USER_BOOK_FOR_WRITE_QUERY, { userBookId: id });
  const entry = user.user_books[0];
  if (entry === undefined)
    throw new WriteRefused(`userBookId ${id} is not in your Hardcover library. Nothing was changed.`);
  assertTitle(bookTitle, entry.book.title, `userBookId ${id}`);
  return entry;
}

async function write<T>(ctx: ApiContext, field: string, document: string, variables: Record<string, unknown>): Promise<T> {
  const data = await graphql<Record<string, unknown>>(ctx, document, variables);
  const failed = mutationError(field, data);
  if (failed !== undefined) throw new Error(failed);
  return data[field] as T;
}

function title(entry: WriteEntry): string {
  return entry.book.title ?? "Untitled";
}

export const updateProgress = mutation(
  {
    title: "Update reading progress",
    description: `Set the current page (or seconds listened, for audiobooks) on the open read of a book you're reading. Refused if the page is past the edition's last page. Saving the very last page finishes the read and marks the book Read, so that needs confirmFinish: true. ${WRITE_NOTE}`,
    input: UpdateProgressInput,
    output: WriteResult,
    approval: always(),
  },
  async (ctx: WriteContext, { userBookId, bookTitle, page, seconds, confirmFinish }) => {
    const entry = await loadEntry(ctx, userBookId, bookTitle);
    const plan = planProgress(entry, { page, seconds, confirmFinish });
    const result = await write<{
      user_book_read?: { progress_pages?: number | null; progress_seconds?: number | null; finished_at?: string | null } | null;
    }>(ctx, "update_user_book_read", UPDATE_PROGRESS_MUTATION, { readId: plan.readId, object: plan.object });
    const read = result.user_book_read;
    return compact({
      changed: true,
      summary: plan.summary,
      userBookId: entry.id,
      bookId: entry.book.id,
      title: title(entry),
      progressPages: read?.progress_pages ?? undefined,
      progressSeconds: read?.progress_seconds ?? undefined,
      finished: read === null || read === undefined ? plan.finishes : read.finished_at !== null && read.finished_at !== undefined,
    });
  },
);

export const setStatus = mutation(
  {
    title: "Change reading status",
    description: `Change a library book's status to want_to_read, currently_reading, read, paused or did_not_finish. Hardcover starts or finishes reads itself: currently_reading on a finished book starts a re-read, and read finishes the open read. ${WRITE_NOTE}`,
    input: SetStatusInput,
    output: WriteResult,
    approval: always(),
  },
  async (ctx: WriteContext, { userBookId, bookTitle, status }) => {
    const entry = await loadEntry(ctx, userBookId, bookTitle);
    const plan = planStatus(entry, status);
    if (plan === undefined)
      return {
        changed: false,
        summary: `'${title(entry)}' is already ${statusLabelFromId(entry.status_id)}; nothing changed.`,
        userBookId: entry.id,
        bookId: entry.book.id,
        title: title(entry),
        status: statusKeyFromId(entry.status_id),
      };
    const result = await write<{ user_book?: { status_id?: number } | null }>(ctx, "update_user_book", SET_STATUS_MUTATION, {
      userBookId: entry.id,
      statusId: plan.statusId,
    });
    return {
      changed: true,
      summary: plan.summary,
      userBookId: entry.id,
      bookId: entry.book.id,
      title: title(entry),
      status: statusKeyFromId(result.user_book?.status_id ?? plan.statusId),
    };
  },
);

export const rateBook = mutation(
  {
    title: "Rate a book",
    description: `Set or change your rating of a book in your library, from 0.5 to 5 in steps of 0.5. ${WRITE_NOTE}`,
    input: RateBookInput,
    output: WriteResult,
    approval: always(),
  },
  async (ctx: WriteContext, { userBookId, bookTitle, rating }) => {
    const value = validateRating(rating);
    const entry = await loadEntry(ctx, userBookId, bookTitle);
    const before = toNumber(entry.rating);
    if (before === value)
      return {
        changed: false,
        summary: `'${title(entry)}' is already rated ${value}; nothing changed.`,
        userBookId: entry.id,
        bookId: entry.book.id,
        title: title(entry),
        rating: value,
      };
    const result = await write<{ user_book?: { rating?: number | string | null } | null }>(
      ctx,
      "update_user_book",
      SET_RATING_MUTATION,
      { userBookId: entry.id, rating: value },
    );
    return {
      changed: true,
      summary: `Rate '${title(entry)}' ${value}${before === undefined ? "" : ` (was ${before})`}.`,
      userBookId: entry.id,
      bookId: entry.book.id,
      title: title(entry),
      rating: toNumber(result.user_book?.rating) ?? value,
    };
  },
);

export const addToWantToRead = mutation(
  {
    title: "Add to Want to Read",
    description:
      "Add a catalog book to your library as Want to Read. Take bookId and bookTitle from searchBooks. Refused if the book is already in your library (the error says its current status). Requires your approval in Executor and the read:catalog and write:library scopes.",
    input: AddToWantToReadInput,
    output: WriteResult,
    approval: always(),
  },
  async (ctx: WriteContext, { bookId, bookTitle }) => {
    const id = validateId("bookId", bookId);
    const data = await graphql<{
      books: Array<{ id: number; title?: string | null }>;
      me: Array<{ user_books: Array<{ id: number; status_id: number }> }> | null;
    }>(ctx, BOOK_FOR_ADD_QUERY, { bookId: id });
    const book = data.books[0];
    if (book === undefined) throw new WriteRefused(`bookId ${id} is not in the Hardcover catalog. Nothing was changed.`);
    assertTitle(bookTitle, book.title, `bookId ${id}`);
    const existing = firstMe<{ user_books: Array<{ id: number; status_id: number }> }>({ data }).user_books[0];
    if (existing !== undefined)
      throw new WriteRefused(
        `'${book.title}' is already in your library as ${statusLabelFromId(existing.status_id)} (userBookId ${existing.id}). Nothing was changed; use setStatus to change its status.`,
      );
    const result = await write<{ id?: number | null; user_book?: { id?: number; status_id?: number } | null }>(
      ctx,
      "insert_user_book",
      ADD_TO_WANT_TO_READ_MUTATION,
      { bookId: id },
    );
    const userBookId = result.user_book?.id ?? result.id;
    if (typeof userBookId !== "number")
      throw new Error("Hardcover accepted the request but returned no library entry; check your Want to Read shelf.");
    return {
      changed: true,
      summary: `Add '${book.title ?? "Untitled"}' to Want to Read.`,
      userBookId,
      bookId: id,
      title: book.title ?? "Untitled",
      status: statusKeyFromId(result.user_book?.status_id ?? 1),
    };
  },
);

export default defineApp(requirements, {
  tools: router(
    {
      currentlyReading,
      library,
      recentlyFinished,
      readingStats,
      findInLibrary,
      searchBooks,
      updateProgress,
      setStatus,
      rateBook,
      addToWantToRead,
    },
    {
      title: "Hardcover reading",
      description:
        "Your Hardcover.app library, progress and reading stats, plus catalog search. Writes (progress, status, rating, Want to Read) each need your approval.",
      instructions:
        "Read before you write. Get userBookId/bookId and the exact title from currentlyReading, library, findInLibrary or searchBooks, and pass that title as bookTitle: every write is refused if it doesn't match. Never guess ids. updateProgress on the last page finishes the book and needs confirmFinish: true.",
    },
  ),
});
