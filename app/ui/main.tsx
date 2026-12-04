import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createAppClient, queryReference } from "apps/client";
import { useAppQuery } from "apps/react";
import type { currentlyReading, readingStats, recentlyFinished } from "../index.js";
import { CurrentlyReading, ReadingStats, RecentlyFinished } from "../schema.js";
import "./style.css";

const client = createAppClient();
const year = new Date().getFullYear();

const readingAtom = client.queryAtom(
  queryReference<typeof currentlyReading>("currentlyReading"),
  { limit: 50 },
  CurrentlyReading,
);
const statsAtom = client.queryAtom(queryReference<typeof readingStats>("readingStats"), { year }, ReadingStats);
const finishedAtom = client.queryAtom(
  queryReference<typeof recentlyFinished>("recentlyFinished"),
  { limit: 8 },
  RecentlyFinished,
);

/** Executor answers a call without a linked account with an "account required" error. */
function needsAccount(error: string | undefined): boolean {
  return error !== undefined && /account/i.test(error) && /(required|link|connect|no )/i.test(error);
}

function formatDate(value: string | undefined): string {
  if (value === undefined || value === "") return "";
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? value
    : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

function Stars({ rating }: { rating: number | undefined }) {
  if (rating === undefined) return null;
  return (
    <span className="rating" aria-label={`Rated ${rating} out of 5`}>
      ★ {rating}
    </span>
  );
}

function Cover({ url, title }: { url: string | undefined; title: string }) {
  return url ? (
    <img className="cover" src={url} alt="" loading="lazy" referrerPolicy="no-referrer" />
  ) : (
    <div className="cover cover-empty" aria-hidden="true">
      {title.slice(0, 1)}
    </div>
  );
}

function ErrorNote({ message }: { message: string }) {
  return (
    <p className="error" role="alert">
      Couldn’t load from Hardcover: {message}
    </p>
  );
}

function ConnectState() {
  return (
    <section className="connect">
      <h2>Connect your Hardcover account</h2>
      <p>
        This dashboard reads your library with a personal Hardcover API token. In Executor, open this app’s
        accounts and connect <strong>Hardcover</strong>.
      </p>
      <ol>
        <li>
          In Hardcover, go to{" "}
          <a href="https://hardcover.app/account/api" target="_blank" rel="noreferrer">
            Account settings → Hardcover API
          </a>{" "}
          and choose <em>New API Key</em>.
        </li>
        <li>
          Grant only <code>read:me</code>, <code>read:library</code> and <code>read:catalog</code>.
        </li>
        <li>
          Paste the token (without <code>Bearer </code>) into Executor’s secure form, then reload this page.
        </li>
      </ol>
    </section>
  );
}

function CurrentlyReadingSection() {
  const { data, pending, error } = useAppQuery(readingAtom);
  const books = data?.books ?? [];
  return (
    <section aria-labelledby="reading-title">
      <div className="section-head">
        <h2 id="reading-title">Currently reading</h2>
        {data && <span className="count">{books.length}</span>}
      </div>
      {error && <ErrorNote message={error} />}
      {pending && !data ? (
        <p className="muted">Loading…</p>
      ) : data && books.length === 0 ? (
        <p className="muted">Nothing on your Currently Reading shelf.</p>
      ) : (
        <ul className="cards">
          {books.map((book) => {
            const pct = book.progressPercent;
            return (
              <li className="card" key={book.userBookId}>
                <Cover url={book.coverUrl} title={book.title} />
                <div className="card-body">
                  <h3>{book.url ? <a href={book.url} target="_blank" rel="noreferrer">{book.title}</a> : book.title}</h3>
                  <p className="authors">{book.authors.join(", ") || "Unknown author"}</p>
                  <div
                    className="bar"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct ?? 0}
                    aria-label={`${book.title} progress`}
                  >
                    <span style={{ width: `${pct ?? 0}%` }} />
                  </div>
                  <p className="meta">
                    {pct !== undefined ? `${pct}%` : "No progress yet"}
                    {book.progressPages !== undefined && book.pages !== undefined
                      ? ` · page ${book.progressPages} of ${book.pages}`
                      : book.pages !== undefined
                        ? ` · ${book.pages} pages`
                        : ""}
                    {book.startedAt ? ` · started ${formatDate(book.startedAt)}` : ""}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function StatsSection() {
  const { data, pending, error } = useAppQuery(statsAtom);
  return (
    <section aria-labelledby="stats-title">
      <div className="section-head">
        <h2 id="stats-title">{year} so far</h2>
        {data?.username && <span className="count">@{data.username}</span>}
      </div>
      {error && <ErrorNote message={error} />}
      {pending && !data ? (
        <p className="muted">Loading…</p>
      ) : data ? (
        <>
          <div className="tiles">
            <div className="tile">
              <span className="value">{data.booksFinished}</span>
              <span className="label">books finished</span>
            </div>
            <div className="tile">
              <span className="value">{data.pagesRead.toLocaleString()}</span>
              <span className="label">pages read</span>
            </div>
            <div className="tile">
              <span className="value">{data.averageRating ?? "–"}</span>
              <span className="label">average rating</span>
            </div>
          </div>
          <p className="meta shelf">
            {data.counts.currentlyReading} reading · {data.counts.wantToRead} want to read · {data.counts.read} read ·{" "}
            {data.counts.paused} paused · {data.counts.didNotFinish} did not finish
          </p>
          {data.readsWithoutPageCount > 0 && (
            <p className="meta">{data.readsWithoutPageCount} finished read(s) had no page count.</p>
          )}
        </>
      ) : null}
    </section>
  );
}

function FinishedSection() {
  const { data, pending, error } = useAppQuery(finishedAtom);
  const books = data?.books ?? [];
  return (
    <section aria-labelledby="finished-title">
      <div className="section-head">
        <h2 id="finished-title">Recently finished</h2>
      </div>
      {error && <ErrorNote message={error} />}
      {pending && !data ? (
        <p className="muted">Loading…</p>
      ) : data && books.length === 0 ? (
        <p className="muted">No finished reads yet.</p>
      ) : (
        <ul className="list">
          {books.map((book, i) => (
            <li key={`${book.userBookId}-${book.finishedAt}-${i}`}>
              <Cover url={book.coverUrl} title={book.title} />
              <div>
                <h3>{book.title}</h3>
                <p className="authors">{book.authors.join(", ") || "Unknown author"}</p>
                <p className="meta">
                  Finished {formatDate(book.finishedAt)}
                  {book.startedAt ? ` · started ${formatDate(book.startedAt)}` : ""}
                </p>
              </div>
              <Stars rating={book.rating} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Dashboard() {
  // Every section fails the same way when no account is linked; check one.
  const { error } = useAppQuery(statsAtom);
  return (
    <main>
      <header>
        <span className="mark" aria-hidden="true">
          ❦
        </span>
        <h1>My reading</h1>
        <span className="tag">Hardcover · read-only</span>
      </header>
      {needsAccount(error) ? (
        <ConnectState />
      ) : (
        <>
          <CurrentlyReadingSection />
          <StatsSection />
          <FinishedSection />
        </>
      )}
    </main>
  );
}

const root = document.getElementById("root");
if (root === null) throw new Error("Missing app root");
createRoot(root).render(
  <StrictMode>
    <Dashboard />
  </StrictMode>,
);
