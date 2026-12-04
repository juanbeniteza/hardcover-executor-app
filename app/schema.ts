/** Tool output shapes; safe to import from browser and server code. */
import { array, boolean, number, object, string } from "apps";

const bookFields = {
  userBookId: number({ description: "Hardcover user_book id (the book's entry in your library)" }),
  bookId: number({ description: "Hardcover book id" }),
  title: string(),
  authors: array(string()),
  coverUrl: string({ description: "Cover image URL" }).optional(),
  url: string({ description: "Book page on hardcover.app" }).optional(),
};

export const CurrentlyReadingBook = object({
  ...bookFields,
  pages: number({ description: "Page count: the read's edition, then your library edition, then the book" }).optional(),
  progressPages: number({ description: "Current page" }).optional(),
  progressSeconds: number({ description: "Seconds listened, for audiobooks" }).optional(),
  audioSeconds: number({ description: "Audiobook length in seconds" }).optional(),
  progressPercent: number({ description: "Progress from 0 to 100" }).optional(),
  startedAt: string({ description: "Date this read started (YYYY-MM-DD)" }).optional(),
});

export const CurrentlyReading = object({
  books: array(CurrentlyReadingBook),
});

export const LibraryBook = object({
  ...bookFields,
  status: string({ description: "want_to_read, currently_reading, read, paused, did_not_finish or ignored" }),
  statusLabel: string(),
  rating: number({ description: "Your rating, 0.5–5" }).optional(),
  dateAdded: string({ description: "Date added to your library (YYYY-MM-DD)" }).optional(),
  firstReadDate: string().optional(),
  lastReadDate: string({ description: "Most recent completion date (YYYY-MM-DD)" }).optional(),
  readCount: number().optional(),
});

export const Library = object({
  status: string(),
  limit: number(),
  offset: number(),
  hasMore: boolean({ description: "True when another page may follow; call again with offset + limit" }),
  books: array(LibraryBook),
});

export const FindInLibrary = object({
  query: string(),
  totalMatches: number({ description: "Library entries whose title matched; books holds at most `limit` of them" }),
  scanned: number({ description: "Library entries whose titles were checked" }),
  complete: boolean({ description: "False if the scan stopped early (very large library or time budget)" }),
  books: array(LibraryBook),
});

export const FinishedRead = object({
  ...bookFields,
  startedAt: string().optional(),
  finishedAt: string({ description: "Date finished (YYYY-MM-DD)" }),
  rating: number().optional(),
  pages: number().optional(),
});

export const RecentlyFinished = object({
  since: string().optional(),
  books: array(FinishedRead),
});

export const ReadingStats = object({
  year: number(),
  username: string().optional(),
  counts: object({
    wantToRead: number(),
    currentlyReading: number(),
    read: number(),
    paused: number(),
    didNotFinish: number(),
    total: number(),
  }),
  booksFinished: number({ description: "Distinct books with a read finished in the year" }),
  readsFinished: number({ description: "Finished reads in the year, re-reads included" }),
  pagesRead: number({ description: "Sum of page counts of the year's finished reads" }),
  readsWithoutPageCount: number({ description: "Finished reads with no known page count, left out of pagesRead" }),
  averageRating: number({ description: "Average of your ratings of the books finished that year" }).optional(),
  ratedBooks: number(),
  truncated: boolean({ description: "True if the year had more reads than the app pages through" }),
});
