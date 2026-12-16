import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { isAxiosError } from "axios";
import {
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeySquare,
  RefreshCw,
  ShieldAlert,
  TriangleAlert,
} from "lucide-react";
import Sidebar from "../../components/widgets/Sidebar";
import Topbar from "../../components/widgets/Topbar";
import { buttonBase, primaryLook, secondaryButton } from "../../components/common/dialogStyles";
import api from "../../services/api";
import { getMyApiKey, revealMyApiKey, type MyApiKey } from "../../services/my-api-key.service";
import KeyStatusChip from "./KeyStatusChip";
import { formatDate, formatDay, formatTime, GUIDE_PATH } from "./keyDisplay";

/**
 * My API Key: the data API key an admin gave this account on the API Keys
 * page, for the account's own system to read station data with
 * (EXTERNAL_API.md). Any role may open it; the menu shows it only to
 * accounts that were given a key.
 */

/** The data API's address, e.g. "https://proteus.wqmscloud.com/api/external/v1". */
const dataApiAddress = (): string =>
  new URL(
    `${(api.defaults.baseURL ?? "/api").replace(/\/+$/, "")}/external/v1`,
    window.location.origin,
  ).href;

/** What to tell the user when a request fails. */
const errorMessage = (error: unknown, fallback: string): string => {
  if (isAxiosError(error)) {
    if (!error.response) {
      return "Couldn't reach the server. Check the connection and try again.";
    }
    const message = error.response.data?.error;
    if (error.response.status < 500 && typeof message === "string" && message) return message;
  }
  return fallback;
};

// One complete class list each: see components/common/dialogStyles.ts.
const tallPrimaryButton = `${buttonBase} h-11 ${primaryLook}`;
const tallSecondaryButton = `${buttonBase} h-11 border border-line bg-white text-ink hover:bg-brand-light focus-visible:outline-brand`;
const iconButton =
  "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-ink transition-colors hover:bg-brand-light focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";
const cardClass = "min-w-0 overflow-hidden rounded-2xl border border-line bg-white shadow-sm";
const cardHeaderClass =
  "flex flex-wrap items-center justify-between gap-3 border-b border-line bg-[#F8FBFE] px-4 py-4 sm:px-5";

export default function MyApiKeyPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  /** undefined while loading; null: the account has no key. */
  const [myKey, setMyKey] = useState<MyApiKey | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    getMyApiKey()
      .then((key) => {
        if (!cancelled) setMyKey(key);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(errorMessage(error, "Your key couldn't be loaded."));
      });
    return () => {
      cancelled = true;
    };
  }, [reloads]);

  return (
    <div className="flex min-h-screen min-w-0 overflow-x-hidden bg-page text-ink">
      <Sidebar active="My API Key" isOpen={sidebarOpen} onToggle={setSidebarOpen} />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar title="My API Key" onMenuToggle={() => setSidebarOpen(true)} />

        <main className="min-w-0 flex-1 bg-page p-4 sm:p-6">
          <div className="mx-auto max-w-4xl space-y-6">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-brand">Data API</p>
              <h1 className="mt-1 text-xl font-semibold tracking-tight text-ink sm:text-2xl">
                My API Key
              </h1>
              <p className="mt-1 max-w-3xl text-sm text-muted">
                With this key, your own system can read station data through
                the data API, without signing in.
              </p>
            </div>

            {loadError ? (
              <section className={cardClass}>
                <div className="flex min-h-[220px] flex-col items-center justify-center gap-4 px-5 py-10 text-center">
                  <p role="alert" className="max-w-md text-sm text-red-700">
                    {loadError}
                  </p>
                  <button
                    type="button"
                    onClick={() => setReloads((n) => n + 1)}
                    className={secondaryButton}
                  >
                    <RefreshCw className="h-4 w-4" />
                    Try again
                  </button>
                </div>
              </section>
            ) : myKey === undefined ? (
              <section className={cardClass}>
                <div className="flex min-h-[220px] flex-col items-center justify-center gap-3">
                  <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-brand/20 border-t-brand" />
                  <p className="text-sm text-muted">Loading your key...</p>
                </div>
              </section>
            ) : myKey === null ? (
              <section className={cardClass}>
                <div className="flex min-h-[260px] flex-col items-center justify-center px-5 py-10 text-center">
                  <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-line bg-sidebar">
                    <KeySquare className="h-8 w-8 text-brand" />
                  </div>
                  <h2 className="mb-2 text-lg font-semibold text-ink">You don't have an API key</h2>
                  <p className="max-w-md text-sm leading-relaxed text-muted">
                    An API key lets your own system read station data. Ask
                    your administrator if you need one.
                  </p>
                </div>
              </section>
            ) : (
              <>
                {/* A new key or status starts afresh, with nothing shown. */}
                <KeyCard
                  key={`${myKey.id}:${myKey.status}`}
                  myKey={myKey}
                  onStale={() => setReloads((n) => n + 1)}
                />
                <HowToUse />
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}

/** The key, hidden until asked for, and what it can read. */
function KeyCard({ myKey, onStale }: { myKey: MyApiKey; onStale: () => void }) {
  const titleId = useId();
  const keyFieldId = useId();
  const keyStatusId = useId();
  const keyField = useRef<HTMLInputElement>(null);
  /** The key itself, once fetched. Kept only in this page, never stored. */
  const [key, setKey] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Counts requests to select the shown key, so Ctrl+C copies it. */
  const [selections, setSelections] = useState(0);

  useEffect(() => {
    if (selections > 0) keyField.current?.select();
  }, [selections]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 3000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  /** The key, from the server the first time it is needed. */
  const fetchKey = async (): Promise<string | null> => {
    if (key) return key;
    setBusy(true);
    setError(null);
    try {
      const value = await revealMyApiKey();
      setKey(value);
      return value;
    } catch (err) {
      setError(errorMessage(err, "Your key couldn't be shown. Please try again."));
      // Revoked, or expired, since the page loaded: show it as it is now.
      if (isAxiosError(err) && err.response?.status === 404) onStale();
      return null;
    } finally {
      setBusy(false);
    }
  };

  const toggleShown = async () => {
    if (shown) {
      setShown(false);
      return;
    }
    if (await fetchKey()) setShown(true);
  };

  const copy = async () => {
    const value = await fetchKey();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setCopyFailed(false);
    } catch {
      // No clipboard access (e.g. a plain-http address): show the key and
      // select it, so Ctrl+C copies it.
      setShown(true);
      setCopyFailed(true);
      setSelections((n) => n + 1);
    }
  };

  const works = myKey.status === "active";
  const keyFieldShown = works && myKey.canReveal;

  return (
    <section aria-labelledby={titleId} className={cardClass}>
      <div className={cardHeaderClass}>
        <div>
          <h2 id={titleId} className="text-base font-semibold text-ink">
            Your key
          </h2>
          <p className="mt-1 text-xs text-muted">From your administrator. Times are Malaysian time.</p>
        </div>
        <KeyStatusChip status={myKey.status} />
      </div>

      <div className="space-y-5 px-4 py-5 sm:px-5">
        {keyFieldShown ? (
          <div>
            <label htmlFor={keyFieldId} className="mb-2 block text-sm font-semibold text-ink">
              API key
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id={keyFieldId}
                ref={keyField}
                type="text"
                readOnly
                value={shown && key ? key : `${myKey.keyPrefix}${"•".repeat(24)}`}
                onFocus={(e) => {
                  if (shown) e.target.select();
                }}
                spellCheck={false}
                aria-describedby={keyStatusId}
                className="h-11 w-full min-w-0 rounded-xl border border-line bg-sidebar/60 px-4 font-mono text-xs text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={toggleShown}
                  disabled={busy}
                  className={`${tallSecondaryButton} flex-1 sm:flex-none`}
                >
                  {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  {shown ? "Hide" : "Show"}
                </button>
                <button
                  type="button"
                  onClick={copy}
                  disabled={busy}
                  className={`${tallPrimaryButton} flex-1 sm:flex-none`}
                >
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
            <p id={keyStatusId} role="status" className="mt-1.5 min-h-[1rem] text-xs text-muted">
              {copyFailed
                ? "Couldn't copy automatically. The key is selected: press Ctrl+C (or ⌘C) to copy it."
                : copied
                  ? "The key is on your clipboard."
                  : ""}
            </p>
            {error && (
              <p role="alert" className="mt-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                {error}
              </p>
            )}
          </div>
        ) : works ? (
          <Notice tone="amber">
            Your key works, but it can't be shown here. Ask your administrator
            for a new one.
          </Notice>
        ) : myKey.status === "expired" ? (
          <Notice tone="amber">
            This key stopped working
            {myKey.lastDay ? ` at the end of ${formatDay(myKey.lastDay)}` : ""}. Ask
            your administrator if you need a new one.
          </Notice>
        ) : (
          <Notice tone="slate">
            This key was revoked
            {myKey.revokedAt ? ` on ${formatTime(myKey.revokedAt)}` : ""}, so it no
            longer works. Ask your administrator if you need a new one.
          </Notice>
        )}

        <dl className="grid grid-cols-1 gap-x-6 gap-y-4 rounded-xl border border-line bg-sidebar/40 px-4 py-4 text-sm sm:grid-cols-2">
          <Detail term="Stations it can read">
            {myKey.allStations ? (
              "All stations"
            ) : (
              <ul className="space-y-0.5">
                {myKey.stations.map((station) => (
                  <li key={station.id} className="break-words">
                    {station.code ? (
                      <>
                        <span className="font-medium">{station.code}</span>
                        {station.name && <span className="text-muted"> · {station.name}</span>}
                      </>
                    ) : (
                      <span className="italic text-muted">Deleted station</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Detail>
          <Detail term="Last day">
            {myKey.lastDay ? formatDay(myKey.lastDay) : "No end date"}
          </Detail>
          <Detail term="Last used">
            {myKey.lastUsedAt ? formatTime(myKey.lastUsedAt) : "Never"}
          </Detail>
          <Detail term="Given on">{formatDate(myKey.createdAt)}</Detail>
          {/* The key field shows this already. */}
          {!keyFieldShown && (
            <Detail term="Key starts with">
              <code className="rounded-md bg-white px-1.5 py-0.5 font-mono text-xs">
                {myKey.keyPrefix}…
              </code>
            </Detail>
          )}
        </dl>
      </div>
    </section>
  );
}

function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold uppercase tracking-wide text-[#466982]">{term}</dt>
      <dd className="mt-1 text-ink">{children}</dd>
    </div>
  );
}

function Notice({ tone, children }: { tone: "amber" | "slate"; children: ReactNode }) {
  const look =
    tone === "amber"
      ? "border-amber-200 bg-amber-50 text-amber-800"
      : "border-slate-200 bg-slate-50 text-slate-700";
  return (
    <div className={`flex gap-3 rounded-xl border px-4 py-3 text-sm ${look}`}>
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p>{children}</p>
    </div>
  );
}

/** The API's address, how to send the key, and a request to try. */
function HowToUse() {
  const titleId = useId();
  const address = dataApiAddress();

  return (
    <section aria-labelledby={titleId} className={cardClass}>
      <div className={cardHeaderClass}>
        <div>
          <h2 id={titleId} className="text-base font-semibold text-ink">
            How to use it
          </h2>
          <p className="mt-1 text-xs text-muted">
            Your system sends the key with every request, in the X-API-Key header.
          </p>
        </div>
      </div>

      <div className="space-y-5 px-4 py-5 sm:px-5">
        <div>
          <h3 className="text-sm font-semibold text-ink">API address</h3>
          <CodeLine what="API address" text={address} />
        </div>

        <div>
          <h3 className="text-sm font-semibold text-ink">Try it</h3>
          <p className="mt-1 text-sm text-muted">
            Each of these lists the stations your key can read. Put your key
            in place of <code className="font-mono text-xs text-ink">YOUR_KEY</code>.
          </p>
          <p className="mt-3 text-xs font-semibold text-[#466982]">Command line (curl)</p>
          <CodeLine
            what="curl example"
            text={`curl -H "X-API-Key: YOUR_KEY" ${address}/stations`}
          />
          <p className="mt-3 text-xs font-semibold text-[#466982]">Windows PowerShell</p>
          <CodeLine
            what="PowerShell example"
            text={`Invoke-RestMethod -Uri "${address}/stations" -Headers @{ "X-API-Key" = "YOUR_KEY" }`}
          />
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <a href={GUIDE_PATH} target="_blank" rel="noopener noreferrer" className={secondaryButton}>
            <BookOpen className="h-4 w-4" />
            Open the API guide
            <ExternalLink className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
          <p className="text-sm text-muted">Every request, its options and the data it returns.</p>
        </div>

        <div className="flex gap-3 rounded-xl border border-line bg-brand-light/40 px-4 py-3 text-sm text-ink">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
          <p>
            Keep your key private, like a password: anyone who has it can read
            the same station data. Don't put it in a web page, a shared
            document or code that others can see. If it gets out, ask your
            administrator to revoke it and give you a new one.
          </p>
        </div>
      </div>
    </section>
  );
}

/** A line of code to copy, such as the API address. */
function CodeLine({ what, text }: { what: string; text: string }) {
  const code = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // No clipboard access: select it, so Ctrl+C copies it.
      if (code.current) window.getSelection()?.selectAllChildren(code.current);
    }
  };

  return (
    <div className="mt-2 flex items-start gap-2">
      <code
        ref={code}
        className="min-w-0 flex-1 whitespace-pre-wrap break-words rounded-xl border border-line bg-sidebar/60 px-4 py-2.5 font-mono text-xs leading-5 text-ink"
      >
        {text}
      </code>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? `${what} copied` : `Copy the ${what}`}
        title={copied ? "Copied" : "Copy"}
        className={iconButton}
      >
        {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
      </button>
    </div>
  );
}
