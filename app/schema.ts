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

// ---------------------------------------------------------------------------
// Catalog search

export const SearchBooks = object({
  query: string(),
  books: array(
    object({
      bookId: number({ description: "Hardcover book id; pass it with the title to addToWantToRead" }),
      title: string(),
      authors: array(string()),
      releaseYear: number().optional(),
      pages: number().optional(),
      coverUrl: string().optional(),
      url: string().optional(),
      usersCount: number({ description: "Hardcover users who saved this book" }).optional(),
      inLibrary: object({
        userBookId: number(),
        status: string(),
      }).optional(),
    }),
  ),
});

// ---------------------------------------------------------------------------
// Write inputs. Executor's approval prompt shows these arguments as JSON in
// this order, so each starts with the id, then the book's title, then the
// change in human terms. Tools refuse unless bookTitle is the id's real title.

const bookTitle = string({
  minLength: 1,
  description:
    "The book's exact title as the read tools return it (case, accents and spacing are ignored). The write is refused unless it matches the id.",
});
const userBookId = number({
  description: "userBookId of the library entry, from currentlyReading, library, findInLibrary or searchBooks",
});

export const UpdateProgressFields = {
  userBookId,
  bookTitle,
  page: number({ description: "The page you're on now (print and ebooks). Give this or seconds." }).optional(),
  seconds: number({ description: "Seconds listened so far (audiobooks). Give this or page." }).optional(),
  confirmFinish: boolean({
    description:
      "Required, and only allowed, when page or seconds is the very end: that finishes the read and marks the book Read.",
  }).optional(),
};
export const UpdateProgressInput = object(UpdateProgressFields);

export const SetStatusFields = {
  userBookId,
  bookTitle,
  status: string({ description: "New status: want_to_read, currently_reading, read, paused or did_not_finish" }),
};
export const SetStatusInput = object(SetStatusFields);

export const RateBookFields = {
  userBookId,
  bookTitle,
  rating: number({ description: "Your rating from 0.5 to 5, in steps of 0.5" }),
};
export const RateBookInput = object(RateBookFields);

export const AddToWantToReadFields = {
  bookId: number({ description: "Hardcover book id from searchBooks" }),
  bookTitle,
};
export const AddToWantToReadInput = object(AddToWantToReadFields);

export const WriteResult = object({
  changed: boolean({ description: "False when nothing needed to change" }),
  summary: string({ description: "What changed, in words" }),
  userBookId: number(),
  bookId: number(),
  title: string(),
  status: string().optional(),
  rating: number().optional(),
  progressPages: number().optional(),
  progressSeconds: number().optional(),
  finished: boolean().optional(),
});
