/**
 * Hardcover GraphQL documents, raw response types and pure mapping helpers.
 *
 * This module has no imports so tests can load it directly. Every document is
 * read-only (`query` operations only) and is validated against Hardcover's
 * published schema by `scripts/validate-graphql.mjs`.
 */

export const HARDCOVER_GRAPHQL_URL = "https://api.hardcover.app/v1/graphql";
export const HARDCOVER_USER_AGENT = "hardcover-executor-app/0.1 (Executor app; read-only)";
/** Hardcover silently cuts `user_book_reads` results above this size. */
export const MAX_ROWS_PER_PAGE = 1000;
/** Safety cap on pages fetched for one year's stats (25,000 reads). */
export const MAX_STATS_PAGES = 25;
/** Rows per page when scanning library titles for `findInLibrary`. */
export const TITLE_SCAN_PAGE_SIZE = 1000;
/** Safety cap on title-scan pages (25,000 library entries). */
export const MAX_TITLE_SCAN_PAGES = 25;
/** Stop scanning after this long, well inside Hardcover's 30 s query timeout and the call budget. */
export const TITLE_SCAN_BUDGET_MS = 20_000;

// ---------------------------------------------------------------------------
// Statuses

export const STATUSES = [
  { id: 1, key: "want_to_read", label: "Want to Read" },
  { id: 2, key: "currently_reading", label: "Currently Reading" },
  { id: 3, key: "read", label: "Read" },
  { id: 4, key: "paused", label: "Paused" },
  { id: 5, key: "did_not_finish", label: "Did Not Finish" },
  { id: 6, key: "ignored", label: "Ignored" },
] as const;

export type StatusKey = (typeof STATUSES)[number]["key"];
/** Statuses a caller may ask the `library` tool for. "ignored" is left out on purpose. */
export const LIBRARY_STATUS_KEYS = [
  "want_to_read",
  "currently_reading",
  "read",
  "paused",
  "did_not_finish",
] as const satisfies readonly StatusKey[];
export type LibraryStatusKey = (typeof LIBRARY_STATUS_KEYS)[number];

export function statusIdFromKey(key: string): number | undefined {
  return STATUSES.find((status) => status.key === key)?.id;
}

export function statusKeyFromId(id: number): StatusKey | "unknown" {
  return STATUSES.find((status) => status.id === id)?.key ?? "unknown";
}

export function statusLabelFromId(id: number): string {
  return STATUSES.find((status) => status.id === id)?.label ?? `Status ${id}`;
}

// ---------------------------------------------------------------------------
// GraphQL documents (queries only)

const BOOK_FIELDS = `
  id
  title
  slug
  pages
  image { url }
  contributions(limit: 5) { contribution author { name } }
`;

export const ME_QUERY = `
query HardcoverMe {
  me {
    id
    username
  }
}`;

export const CURRENTLY_READING_QUERY = `
query HardcoverCurrentlyReading($limit: Int!) {
  me {
    id
    user_books(
      where: { status_id: { _eq: 2 } }
      order_by: { updated_at: desc_nulls_last }
      limit: $limit
    ) {
      id
      status_id
      rating
      date_added
      book { ${BOOK_FIELDS} }
      edition { pages audio_seconds }
      user_book_reads(order_by: { id: desc }, limit: 5) {
        started_at
        finished_at
        progress
        progress_pages
        progress_seconds
        edition { pages audio_seconds }
      }
    }
  }
}`;

export const LIBRARY_QUERY = `
query HardcoverLibrary($statusId: Int!, $limit: Int!, $offset: Int!) {
  me {
    id
    user_books(
      where: { status_id: { _eq: $statusId } }
      order_by: [{ date_added: desc }, { id: desc }]
      limit: $limit
      offset: $offset
    ) {
      id
      status_id
      rating
      date_added
      first_read_date
      last_read_date
      read_count
      book { ${BOOK_FIELDS} }
    }
  }
}`;

/**
 * Hardcover refuses `_ilike` and related operators ("not permitted on this
 * server"), so title search pages through the user's own library, id and title
 * only, and matches in app code.
 */
export const LIBRARY_TITLES_QUERY = `
query HardcoverLibraryTitles($limit: Int!, $offset: Int!) {
  me {
    id
    user_books(order_by: { id: asc }, limit: $limit, offset: $offset) {
      id
      book { title }
    }
  }
}`;

/** Full rows for the user books a title search matched. */
export const USER_BOOKS_BY_ID_QUERY = `
query HardcoverUserBooksById($ids: [Int!]!) {
  me {
    id
    user_books(
      where: { id: { _in: $ids } }
      order_by: [{ date_added: desc }, { id: desc }]
    ) {
      id
      status_id
      rating
      date_added
      first_read_date
      last_read_date
      read_count
      book { ${BOOK_FIELDS} }
    }
  }
}`;

export const FINISHED_READS_QUERY = `
query HardcoverFinishedReads(
  $userId: Int!
  $since: date!
  $until: date!
  $limit: Int!
  $offset: Int!
) {
  user_book_reads(
    where: {
      user_book: { user_id: { _eq: $userId } }
      finished_at: { _gte: $since, _lte: $until }
    }
    order_by: [{ finished_at: desc }, { id: desc }]
    limit: $limit
    offset: $offset
  ) {
    id
    started_at
    finished_at
    edition { pages audio_seconds }
    user_book {
      id
      status_id
      rating
      edition { pages audio_seconds }
      book { ${BOOK_FIELDS} }
    }
  }
}`;

export const STATUS_COUNTS_QUERY = `
query HardcoverStatusCounts {
  me {
    id
    username
    want_to_read: user_books_aggregate(where: { status_id: { _eq: 1 } }) { aggregate { count } }
    currently_reading: user_books_aggregate(where: { status_id: { _eq: 2 } }) { aggregate { count } }
    read: user_books_aggregate(where: { status_id: { _eq: 3 } }) { aggregate { count } }
    paused: user_books_aggregate(where: { status_id: { _eq: 4 } }) { aggregate { count } }
    did_not_finish: user_books_aggregate(where: { status_id: { _eq: 5 } }) { aggregate { count } }
  }
}`;

export const SEARCH_BOOKS_QUERY = `
query HardcoverSearchBooks($query: String!, $perPage: Int!) {
  search(query: $query, query_type: "Book", per_page: $perPage, page: 1) {
    error
    ids
    results
  }
}`;

/** Which of these books are already in the caller's library. */
export const LIBRARY_ENTRIES_FOR_BOOKS_QUERY = `
query HardcoverLibraryEntriesForBooks($bookIds: [Int!]!) {
  me {
    id
    user_books(where: { book_id: { _in: $bookIds } }) {
      id
      book_id
      status_id
    }
  }
}`;

/** A library entry a write will change, with its open read. Scoped to `me`, so only the caller's own. */
export const USER_BOOK_FOR_WRITE_QUERY = `
query HardcoverUserBookForWrite($userBookId: Int!) {
  me {
    id
    user_books(where: { id: { _eq: $userBookId } }, limit: 1) {
      id
      status_id
      rating
      book { id title pages }
      edition { pages audio_seconds }
      user_book_reads(where: { finished_at: { _is_null: true } }, order_by: { id: desc }, limit: 1) {
        id
        started_at
        edition_id
        progress_pages
        progress_seconds
        edition { pages audio_seconds }
      }
    }
  }
}`;

/** The catalog book `addToWantToRead` adds, and whether the caller already has it. */
export const BOOK_FOR_ADD_QUERY = `
query HardcoverBookForAdd($bookId: Int!) {
  books(where: { id: { _eq: $bookId } }, limit: 1) {
    id
    title
    slug
  }
  me {
    id
    user_books(where: { book_id: { _eq: $bookId } }, limit: 1) {
      id
      status_id
    }
  }
}`;

// Mutations. These four, and only these, are allowed by scripts/validate-graphql.mjs.

export const UPDATE_PROGRESS_MUTATION = `
mutation HardcoverUpdateProgress($readId: Int!, $object: DatesReadInput!) {
  update_user_book_read(id: $readId, object: $object) {
    error
    id
    user_book_read { id started_at finished_at progress_pages progress_seconds }
  }
}`;

export const SET_STATUS_MUTATION = `
mutation HardcoverSetStatus($userBookId: Int!, $statusId: Int!) {
  update_user_book(id: $userBookId, object: { status_id: $statusId }) {
    error
    id
    user_book { id status_id }
  }
}`;

export const SET_RATING_MUTATION = `
mutation HardcoverSetRating($userBookId: Int!, $rating: numeric!) {
  update_user_book(id: $userBookId, object: { rating: $rating }) {
    error
    id
    user_book { id rating }
  }
}`;

export const ADD_TO_WANT_TO_READ_MUTATION = `
mutation HardcoverAddToWantToRead($bookId: Int!) {
  insert_user_book(object: { book_id: $bookId, status_id: 1 }) {
    error
    id
    user_book { id status_id book { id title } }
  }
}`;

/** Every document the app sends, for schema validation. */
export const ALL_DOCUMENTS = {
  ME_QUERY,
  CURRENTLY_READING_QUERY,
  LIBRARY_QUERY,
  LIBRARY_TITLES_QUERY,
  USER_BOOKS_BY_ID_QUERY,
  FINISHED_READS_QUERY,
  STATUS_COUNTS_QUERY,
  SEARCH_BOOKS_QUERY,
  LIBRARY_ENTRIES_FOR_BOOKS_QUERY,
  USER_BOOK_FOR_WRITE_QUERY,
  BOOK_FOR_ADD_QUERY,
  UPDATE_PROGRESS_MUTATION,
  SET_STATUS_MUTATION,
  SET_RATING_MUTATION,
  ADD_TO_WANT_TO_READ_MUTATION,
} as const;

/** The only mutations the app may send: operation name → allowed root fields. */
export const APPROVED_MUTATIONS: Readonly<Record<string, readonly string[]>> = {
  HardcoverUpdateProgress: ["update_user_book_read"],
  HardcoverSetStatus: ["update_user_book"],
  HardcoverSetRating: ["update_user_book"],
  HardcoverAddToWantToRead: ["insert_user_book"],
};

// ---------------------------------------------------------------------------
// Raw response shapes (only the fields the documents select)

export type RawNumeric = number | string | null | undefined;

export interface RawEdition {
  pages?: number | null;
  audio_seconds?: number | null;
}

export interface RawBook {
  id: number;
  title?: string | null;
  slug?: string | null;
  pages?: number | null;
  image?: { url?: string | null } | null;
  contributions?: Array<{ contribution?: string | null; author?: { name?: string | null } | null }> | null;
}

export interface RawRead {
  id?: number;
  started_at?: string | null;
  finished_at?: string | null;
  progress?: RawNumeric;
  progress_pages?: number | null;
  progress_seconds?: number | null;
  edition?: RawEdition | null;
}

export interface RawUserBook {
  id: number;
  status_id: number;
  rating?: RawNumeric;
  date_added?: string | null;
  first_read_date?: string | null;
  last_read_date?: string | null;
  read_count?: number | null;
  book: RawBook;
  edition?: RawEdition | null;
  user_book_reads?: RawRead[] | null;
}

export interface RawFinishedRead extends RawRead {
  user_book: Omit<RawUserBook, "user_book_reads" | "date_added"> & { date_added?: string | null };
}

export interface RawStatusCounts {
  id: number;
  username?: string | null;
  want_to_read: { aggregate: { count: number } | null };
  currently_reading: { aggregate: { count: number } | null };
  read: { aggregate: { count: number } | null };
  paused: { aggregate: { count: number } | null };
  did_not_finish: { aggregate: { count: number } | null };
}

// ---------------------------------------------------------------------------
// Mapping helpers

export function toNumber(value: RawNumeric): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function positive(value: number | null | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function text(value: string | null | undefined): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/** Remove keys whose value is undefined, so outputs are plain JSON. */
export function compact<T extends Record<string, unknown>>(value: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value)) if (v !== undefined) out[key] = v;
  return out as T;
}

export function authorsOf(book: RawBook): string[] {
  const contributions = book.contributions ?? [];
  const primary = contributions.filter(
    (c) => c.contribution === null || c.contribution === undefined || c.contribution === "" || c.contribution === "Author",
  );
  const chosen = primary.length > 0 ? primary : contributions;
  const names: string[] = [];
  for (const c of chosen) {
    const name = text(c.author?.name);
    if (name !== undefined && !names.includes(name)) names.push(name);
  }
  return names;
}

export interface BookSummary {
  userBookId: number;
  bookId: number;
  title: string;
  authors: string[];
  coverUrl?: string;
  url?: string;
}

export function bookSummary(userBook: { id: number; book: RawBook }): BookSummary {
  const slug = text(userBook.book.slug);
  return compact({
    userBookId: userBook.id,
    bookId: userBook.book.id,
    title: text(userBook.book.title) ?? "Untitled",
    authors: authorsOf(userBook.book),
    coverUrl: text(userBook.book.image?.url),
    url: slug === undefined ? undefined : `https://hardcover.app/books/${slug}`,
  });
}

/** Page count of a read: the read's edition, then the library edition, then the book. */
export function totalPages(
  read: Pick<RawRead, "edition"> | undefined,
  userBook: { edition?: RawEdition | null; book: Pick<RawBook, "pages"> },
): number | undefined {
  return positive(read?.edition?.pages) ?? positive(userBook.edition?.pages) ?? positive(userBook.book.pages);
}

function totalAudioSeconds(
  read: Pick<RawRead, "edition"> | undefined,
  userBook: { edition?: RawEdition | null },
): number | undefined {
  return positive(read?.edition?.audio_seconds) ?? positive(userBook.edition?.audio_seconds);
}

/** The read in progress: the newest one without `finished_at`, else the newest one. */
export function currentRead(reads: readonly RawRead[] | null | undefined): RawRead | undefined {
  const list = reads ?? [];
  return list.find((r) => r.finished_at === null || r.finished_at === undefined) ?? list[0];
}

function clampPercent(value: number): number {
  return Math.round(Math.min(100, Math.max(0, value)) * 10) / 10;
}

export interface Progress {
  pages?: number;
  progressPages?: number;
  progressSeconds?: number;
  audioSeconds?: number;
  progressPercent?: number;
  startedAt?: string;
}

/**
 * Progress of a currently-reading book. Percent comes from pages read over the
 * page count (read edition → library edition → book), then from listened
 * seconds over the audiobook length, then from Hardcover's own `progress`
 * value, which is read as a 0–100 percentage.
 */
export function progressFor(userBook: Pick<RawUserBook, "edition" | "book" | "user_book_reads">): Progress {
  const read = currentRead(userBook.user_book_reads);
  const pages = totalPages(read, userBook);
  const audioSeconds = totalAudioSeconds(read, userBook);
  const progressPages = typeof read?.progress_pages === "number" && read.progress_pages >= 0 ? read.progress_pages : undefined;
  const progressSeconds =
    typeof read?.progress_seconds === "number" && read.progress_seconds >= 0 ? read.progress_seconds : undefined;
  let progressPercent: number | undefined;
  if (progressPages !== undefined && pages !== undefined) progressPercent = clampPercent((progressPages / pages) * 100);
  else if (progressSeconds !== undefined && audioSeconds !== undefined)
    progressPercent = clampPercent((progressSeconds / audioSeconds) * 100);
  else {
    const raw = toNumber(read?.progress);
    if (raw !== undefined) progressPercent = clampPercent(raw);
  }
  return compact({
    pages,
    progressPages,
    progressSeconds,
    audioSeconds,
    progressPercent,
    startedAt: text(read?.started_at),
  });
}

// ---------------------------------------------------------------------------
// Stats

export interface StatusCounts {
  wantToRead: number;
  currentlyReading: number;
  read: number;
  paused: number;
  didNotFinish: number;
  total: number;
}

export function statusCounts(raw: RawStatusCounts): StatusCounts {
  const n = (v: { aggregate: { count: number } | null }) => v.aggregate?.count ?? 0;
  const counts = {
    wantToRead: n(raw.want_to_read),
    currentlyReading: n(raw.currently_reading),
    read: n(raw.read),
    paused: n(raw.paused),
    didNotFinish: n(raw.did_not_finish),
  };
  return { ...counts, total: Object.values(counts).reduce((a, b) => a + b, 0) };
}

export interface YearStats {
  booksFinished: number;
  readsFinished: number;
  pagesRead: number;
  readsWithoutPageCount: number;
  averageRating?: number;
  ratedBooks: number;
}

/**
 * Stats over a year's finished reads. A book finished twice counts once in
 * `booksFinished` and in the rating average, but its pages count per read.
 */
export function yearStats(reads: readonly RawFinishedRead[]): YearStats {
  const books = new Map<number, number | undefined>();
  let pagesRead = 0;
  let readsWithoutPageCount = 0;
  for (const read of reads) {
    books.set(read.user_book.id, toNumber(read.user_book.rating));
    const pages = totalPages(read, read.user_book);
    if (pages === undefined) readsWithoutPageCount += 1;
    else pagesRead += pages;
  }
  const ratings = [...books.values()].filter((r): r is number => r !== undefined && r > 0);
  const averageRating =
    ratings.length === 0 ? undefined : Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 100) / 100;
  return compact({
    booksFinished: books.size,
    readsFinished: reads.length,
    pagesRead,
    readsWithoutPageCount,
    averageRating,
    ratedBooks: ratings.length,
  });
}

// ---------------------------------------------------------------------------
// Inputs

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function yearRange(year: number): { since: string; until: string } {
  return { since: `${year}-01-01`, until: `${year}-12-31` };
}

/** Lowercase, accents removed, whitespace collapsed: "  Dorian  GRÄY" → "dorian gray". */
export function normalizeTitle(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Ids of library rows whose book title contains `term`, ignoring case and accents, in input order. */
export function matchTitles(
  rows: ReadonlyArray<{ id: number; book?: { title?: string | null } | null }>,
  term: string,
): number[] {
  const needle = normalizeTitle(term);
  if (needle === "") return [];
  const ids: number[] = [];
  for (const row of rows) {
    const title = row.book?.title;
    if (typeof title === "string" && normalizeTitle(title).includes(needle) && !ids.includes(row.id)) ids.push(row.id);
  }
  return ids;
}

// ---------------------------------------------------------------------------
// Responses

/** What Hardcover said about a refusal: short, sanitized fields only, never the raw body. */
export interface FailureDetail {
  error?: string;
  description?: string;
  scope?: string;
  errors?: string[];
}

export type HardcoverFailure =
  | { kind: "unauthorized" }
  | { kind: "insufficient_scope"; scope?: string; detail?: FailureDetail }
  | { kind: "over_capacity"; detail?: FailureDetail }
  | { kind: "rate_limited" }
  | { kind: "unavailable"; status: number }
  | { kind: "rejected"; status: number; detail?: FailureDetail }
  | { kind: "graphql"; message: string };

const DETAIL_MAX = 200;

/** Shorten a service-provided string and blank out anything shaped like a credential. */
export function sanitize(text: string): string {
  return text
    .replace(/bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/eyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?/g, "[redacted]")
    .replace(/[A-Za-z0-9_\-+/=.]{40,}/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, DETAIL_MAX);
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? sanitize(value) : undefined;
}

function scopeOf(value: unknown): string | undefined {
  if (Array.isArray(value) && value.length > 0 && value.every((s) => typeof s === "string"))
    return sanitize(value.join(" "));
  return str(value);
}

/** One GraphQL-style error entry as `code: message`. */
function describeError(entry: unknown): string | undefined {
  if (typeof entry === "string") return str(entry);
  if (entry === null || typeof entry !== "object") return undefined;
  const e = entry as Record<string, unknown>;
  const ext = (e.extensions ?? {}) as Record<string, unknown>;
  const code = str(ext.code) ?? str(e.code) ?? str(e.error);
  const message = str(e.message) ?? str(e.error_description) ?? str(e.description);
  if (code !== undefined && message !== undefined && code !== message) return sanitize(`${code}: ${message}`);
  return code ?? message;
}

function compactDetail(detail: FailureDetail): FailureDetail | undefined {
  const out = compact({ ...detail }) as FailureDetail;
  return Object.keys(out).length === 0 ? undefined : out;
}

/**
 * The parts of a Hardcover error body worth showing: `error`, `error_description`
 * (or `message`), `scope`, and up to three `errors` entries, wherever they sit.
 * `body` is parsed JSON, or a short non-JSON text body.
 */
export function failureDetail(body: unknown): FailureDetail | undefined {
  if (typeof body === "string") return body.length <= DETAIL_MAX ? compactDetail({ error: str(body) }) : undefined;
  if (body === null || typeof body !== "object") return undefined;
  const r = body as Record<string, unknown>;
  const detail: FailureDetail = {};
  if (typeof r.error === "string") detail.error = str(r.error);
  else if (r.error !== null && typeof r.error === "object") {
    const e = r.error as Record<string, unknown>;
    detail.error = str(e.code) ?? str(e.error) ?? str(e.type);
    detail.description = str(e.message) ?? str(e.description) ?? str(e.error_description);
    detail.scope = scopeOf(e.scope);
  }
  detail.description ??= str(r.error_description) ?? str(r.message) ?? str(r.description);
  detail.scope ??= scopeOf(r.scope) ?? scopeOf(r.required_scope) ?? scopeOf(r.missing_scope);
  if (Array.isArray(r.errors)) {
    const entries = r.errors.slice(0, 3).map(describeError).filter((x): x is string => x !== undefined);
    if (entries.length > 0) detail.errors = entries;
  }
  if (detail.scope === undefined) {
    const nested = findField(body).scope;
    if (nested !== undefined) detail.scope = sanitize(nested);
  }
  return compactDetail(detail);
}

function findField(value: unknown, depth = 0): { scope?: string; code?: string } {
  if (depth > 4 || value === null || typeof value !== "object") return {};
  const record = value as Record<string, unknown>;
  const found: { scope?: string; code?: string } = {};
  for (const key of ["error", "code", "reason"]) {
    const v = record[key];
    if (typeof v === "string") found.code ??= v;
  }
  for (const key of ["scope", "required_scope", "missing_scope"]) {
    const v = record[key];
    if (typeof v === "string") found.scope ??= v;
    if (Array.isArray(v) && v.every((s) => typeof s === "string")) found.scope ??= v.join(" ");
  }
  for (const v of Object.values(record)) {
    if (found.scope !== undefined && found.code !== undefined) break;
    const inner = Array.isArray(v) ? v.map((x) => findField(x, depth + 1)) : [findField(v, depth + 1)];
    for (const i of inner) {
      found.scope ??= i.scope;
      found.code ??= i.code;
    }
  }
  return found;
}

function mentions(body: unknown, needle: string): boolean {
  try {
    return JSON.stringify(body ?? "").includes(needle);
  } catch {
    return false;
  }
}

function withDetail<T extends object>(failure: T, detail: FailureDetail | undefined): T & { detail?: FailureDetail } {
  return detail === undefined ? failure : { ...failure, detail };
}

/**
 * Classify a Hardcover response. Returns `undefined` when `body.data` can be
 * used. `body` is the parsed JSON body, a short text body, or undefined.
 */
export function classifyResponse(status: number, body: unknown): HardcoverFailure | undefined {
  if (status === 401) return { kind: "unauthorized" };
  if (status === 429) return { kind: "rate_limited" };
  if (status >= 500) return { kind: "unavailable", status };
  const fields = findField(body);
  const detail = failureDetail(body);
  if (fields.code === "insufficient_scope" || mentions(body, "insufficient_scope")) {
    const scope = detail?.scope ?? (fields.scope === undefined ? undefined : sanitize(fields.scope));
    return withDetail(scope === undefined ? { kind: "insufficient_scope" as const } : { kind: "insufficient_scope" as const, scope }, detail);
  }
  if (fields.code === "request_exceeds_capacity" || mentions(body, "request_exceeds_capacity"))
    return withDetail({ kind: "over_capacity" as const }, detail);
  if (status < 200 || status >= 300) return withDetail({ kind: "rejected" as const, status }, detail);
  const record = body !== null && typeof body === "object" ? (body as Record<string, unknown>) : undefined;
  const errors = record?.errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const first = errors[0] as { message?: unknown } | undefined;
    const message = typeof first?.message === "string" ? first.message : "Unknown GraphQL error";
    if (/invalid.*jwt|jwt.*(expired|invalid)|unauthori[sz]ed/i.test(message)) return { kind: "unauthorized" };
    return { kind: "graphql", message: sanitize(describeError(errors[0]) ?? message) };
  }
  if (record === undefined || record.data === null || typeof record.data !== "object")
    return withDetail({ kind: "rejected" as const, status }, detail);
  return undefined;
}

/** `error=…; description=…; scope=…; errors=[…]`, or empty. */
export function formatDetail(detail: FailureDetail | undefined): string {
  if (detail === undefined) return "";
  const parts: string[] = [];
  if (detail.error !== undefined) parts.push(`error=${detail.error}`);
  if (detail.description !== undefined) parts.push(`description=${detail.description}`);
  if (detail.scope !== undefined) parts.push(`scope=${detail.scope}`);
  if (detail.errors !== undefined) parts.push(`errors=[${detail.errors.join(" | ")}]`);
  return parts.join("; ");
}

function suffix(detail: FailureDetail | undefined): string {
  const text = formatDetail(detail);
  return text === "" ? "" : ` Hardcover said: ${text.replace(/[.\s]+$/, "")}.`;
}

/** A message for people and agents. Never contains a credential or a raw body. */
export function failureMessage(failure: HardcoverFailure): string {
  switch (failure.kind) {
    case "unauthorized":
      return "Hardcover rejected the API token (401). It may be expired or revoked: create a new one at https://hardcover.app/account/api and reconnect the Hardcover account in Executor.";
    case "insufficient_scope":
      return (
        (failure.scope === undefined
          ? "The Hardcover API token is missing a required scope. Create a token with read:me, read:library and read:catalog and reconnect."
          : `The Hardcover API token is missing the "${failure.scope}" scope. Create a token that includes ${failure.scope} (with read:me, read:library and read:catalog) and reconnect.`) +
        suffix(failure.detail)
      );
    case "over_capacity":
      return `Hardcover refused the request as too large (request_exceeds_capacity). Try a smaller limit.${suffix(failure.detail)}`;
    case "rate_limited":
      return "Hardcover is rate limiting requests. Try again in a minute.";
    case "unavailable":
      return `Hardcover is unavailable right now (HTTP ${failure.status}). Try again later.`;
    case "rejected":
      return `Hardcover refused the request (HTTP ${failure.status}).${suffix(failure.detail)}`;
    case "graphql":
      return `Hardcover API error: ${failure.message}`;
  }
}

// ---------------------------------------------------------------------------
// Writes: pure checks run before any mutation is sent

/** A refusal before writing: bad input, or the input doesn't describe the real book. */
export class WriteRefused extends Error {
  override readonly name = "WriteRefused";
}

/** True when `given` is the book's real title, ignoring case, accents and whitespace. */
export function titlesMatch(given: string, actual: string | null | undefined): boolean {
  return typeof actual === "string" && normalizeTitle(given) !== "" && normalizeTitle(given) === normalizeTitle(actual);
}

export function assertTitle(given: string, actual: string | null | undefined, idLabel: string): void {
  if (!titlesMatch(given, actual))
    throw new WriteRefused(
      `bookTitle "${given}" does not match ${idLabel}, which is "${actual ?? "untitled"}". ` +
        "Nothing was changed. Take the id and title together from currentlyReading, library, findInLibrary or searchBooks.",
    );
}

/** Ratings Hardcover accepts: 0.5 to 5 in half steps. */
export function validateRating(rating: number): number {
  if (!Number.isFinite(rating) || rating < 0.5 || rating > 5 || !Number.isInteger(rating * 2))
    throw new WriteRefused(`rating must be 0.5 to 5 in steps of 0.5 (got ${rating}).`);
  return rating;
}

export function validateId(name: string, value: number): number {
  if (!Number.isInteger(value) || value <= 0) throw new WriteRefused(`${name} must be a positive whole number.`);
  return value;
}

/** A library entry as USER_BOOK_FOR_WRITE_QUERY returns it. */
export interface WriteEntry {
  id: number;
  status_id: number;
  rating?: RawNumeric;
  book: { id: number; title?: string | null; pages?: number | null };
  edition?: RawEdition | null;
  user_book_reads?: Array<{
    id: number;
    started_at?: string | null;
    edition_id?: number | null;
    progress_pages?: number | null;
    progress_seconds?: number | null;
    edition?: RawEdition | null;
  }> | null;
}

/** Optional tool inputs may arrive as null; null means absent. */
export interface ProgressInput {
  page?: number | null;
  seconds?: number | null;
  confirmFinish?: boolean | null;
}

export interface ProgressPlan {
  readId: number;
  /** The DatesReadInput sent to update_user_book_read. */
  object: { progress_pages?: number; progress_seconds?: number; started_at?: string; edition_id?: number };
  unit: "page" | "seconds";
  value: number;
  total?: number;
  finishes: boolean;
  summary: string;
}

function formatSeconds(total: number): string {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

/**
 * Check a progress update against the open read and build the mutation input.
 * Refuses: no open read, both or neither of page/seconds, a value past the end,
 * reaching the end without `confirmFinish: true`, or `confirmFinish` before the end.
 */
export function planProgress(entry: WriteEntry, input: ProgressInput): ProgressPlan {
  const title = entry.book.title ?? "Untitled";
  const read = entry.user_book_reads?.[0];
  if (read === undefined)
    throw new WriteRefused(
      `'${title}' has no open read to update. Set its status to currently_reading first (setStatus), then update progress.`,
    );
  const page = input.page ?? undefined;
  const seconds = input.seconds ?? undefined;
  if ((page === undefined) === (seconds === undefined))
    throw new WriteRefused("Give exactly one of page (for print and ebooks) or seconds (for audiobooks).");
  const unit: "page" | "seconds" = page !== undefined ? "page" : "seconds";
  const value = (page ?? seconds) as number;
  if (!Number.isInteger(value) || value < 0) throw new WriteRefused(`${unit} must be a whole number of 0 or more.`);
  const total =
    unit === "page"
      ? totalPages(read, entry)
      : positive(read.edition?.audio_seconds) ?? positive(entry.edition?.audio_seconds);
  if (total !== undefined && value > total)
    throw new WriteRefused(
      unit === "page"
        ? `page ${value} is past the end of '${title}', which has ${total} pages in this edition.`
        : `seconds ${value} is past the end of '${title}', which is ${total} seconds long.`,
    );
  const finishes = total !== undefined && value === total;
  if (finishes && input.confirmFinish !== true)
    throw new WriteRefused(
      `${unit === "page" ? `Page ${value}` : `${value} seconds`} is the end of '${title}': saving it finishes the read and marks the book Read. ` +
        "Call again with confirmFinish: true to do that.",
    );
  if (!finishes && input.confirmFinish === true)
    throw new WriteRefused(
      `confirmFinish is only for the last ${unit === "page" ? `page (${total ?? "unknown"})` : "second"}; ${value} does not finish '${title}'. Leave it out.`,
    );
  const object = compact({
    progress_pages: unit === "page" ? value : undefined,
    progress_seconds: unit === "seconds" ? value : undefined,
    // Keep the read's start date and edition as they are.
    started_at: text(read.started_at),
    edition_id: typeof read.edition_id === "number" ? read.edition_id : undefined,
  });
  const where =
    unit === "page"
      ? `page ${value}${total === undefined ? "" : ` of ${total}`}`
      : `${formatSeconds(value)}${total === undefined ? "" : ` of ${formatSeconds(total)}`}`;
  const summary = `Set progress on '${title}' to ${where}${finishes ? " (finishes the read and marks it Read)" : ""}.`;
  return compact({ readId: read.id, object, unit, value, total, finishes, summary });
}

/** The status change to send, or `undefined` when the entry already has it. */
export function planStatus(entry: WriteEntry, statusKey: string): { statusId: number; summary: string } | undefined {
  const key = statusKey.trim().toLowerCase();
  const statusId = (LIBRARY_STATUS_KEYS as readonly string[]).includes(key) ? statusIdFromKey(key) : undefined;
  if (statusId === undefined)
    throw new WriteRefused(`Unknown status "${statusKey}". Use one of: ${LIBRARY_STATUS_KEYS.join(", ")}.`);
  if (entry.status_id === statusId) return undefined;
  const title = entry.book.title ?? "Untitled";
  return {
    statusId,
    summary: `Change '${title}' from ${statusLabelFromId(entry.status_id)} to ${statusLabelFromId(statusId)}.`,
  };
}

/**
 * The failure in a write's payload: GraphQL `errors` and the mutation's own
 * `error` field. Returns a sanitized message, or undefined when it succeeded.
 */
export function mutationError(field: string, data: unknown): string | undefined {
  const payload = (data as Record<string, unknown> | null | undefined)?.[field];
  if (payload === null || payload === undefined) return `Hardcover returned no result for ${field}; nothing is known to have changed.`;
  const error = (payload as { error?: unknown }).error;
  if (error === null || error === undefined || error === "") return undefined;
  const textValue = typeof error === "string" ? error : JSON.stringify(error);
  return `Hardcover refused ${field}: ${sanitize(textValue)}`;
}

// ---------------------------------------------------------------------------
// Catalog search

export interface SearchHit {
  bookId: number;
  title: string;
  authors: string[];
  releaseYear?: number;
  pages?: number;
  coverUrl?: string;
  url?: string;
  usersCount?: number;
}

/** Books from `search(...).results`, a Typesense response (`hits[].document`). */
export function parseSearchResults(results: unknown): SearchHit[] {
  const parsed = typeof results === "string" ? safeJson(results) : results;
  const hits = (parsed as { hits?: unknown } | null | undefined)?.hits;
  if (!Array.isArray(hits)) return [];
  const out: SearchHit[] = [];
  for (const hit of hits) {
    const doc = (hit as { document?: Record<string, unknown> } | null)?.document;
    if (doc === undefined || doc === null) continue;
    const bookId = Number(doc.id);
    if (!Number.isInteger(bookId) || bookId <= 0) continue;
    const slug = typeof doc.slug === "string" && doc.slug !== "" ? doc.slug : undefined;
    const image = doc.image as { url?: unknown } | null | undefined;
    out.push(
      compact({
        bookId,
        title: typeof doc.title === "string" && doc.title !== "" ? doc.title : "Untitled",
        authors: Array.isArray(doc.author_names) ? doc.author_names.filter((a): a is string => typeof a === "string") : [],
        releaseYear: typeof doc.release_year === "number" ? doc.release_year : undefined,
        pages: positive(typeof doc.pages === "number" ? doc.pages : undefined),
        coverUrl: typeof image?.url === "string" && image.url !== "" ? image.url : undefined,
        url: slug === undefined ? undefined : `https://hardcover.app/books/${slug}`,
        usersCount: typeof doc.users_count === "number" ? doc.users_count : undefined,
      }),
    );
  }
  return out;
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}
