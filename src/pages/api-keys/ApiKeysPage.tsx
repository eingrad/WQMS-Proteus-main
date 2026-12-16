import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { isAxiosError } from "axios";
import {
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  KeyRound,
  Plus,
  RefreshCw,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import Sidebar from "../../components/widgets/Sidebar";
import Topbar from "../../components/widgets/Topbar";
import { Modal, ModalHeader } from "../../components/common/Modal";
import {
  buttonBase,
  dangerButton,
  modalFooter,
  primaryButton,
  primaryLook,
  secondaryButton,
} from "../../components/common/dialogStyles";
import { getDevices, type Device } from "../../services/device.service";
import {
  createApiKey,
  getApiKeys,
  getKeyAccounts,
  revokeApiKey,
  type ApiKey,
  type KeyAccountChoice,
} from "../../services/api-keys.service";
import KeyStatusChip from "./KeyStatusChip";
import { formatDate, formatDay, formatTime, GUIDE_PATH } from "./keyDisplay";

/**
 * API Keys: keys that let other organisations' systems read station data
 * through the data API (EXTERNAL_API.md). Only the "admin" role may open
 * this page (utils/roles.ts), and the backend refuses everyone else. A key
 * given to a user account shows on that account's My API Key page
 * (MyApiKeyPage.tsx) instead of here.
 */

const MALAYSIA_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;

/** Today's date in Malaysia, e.g. "2026-12-14". */
const malaysianToday = (): string =>
  new Date(Date.now() + MALAYSIA_UTC_OFFSET_MS).toISOString().slice(0, 10);

/** The same date a year later ("2026-12-14" → "2027-12-14"). */
const aYearAfter = (day: string): string => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year + 1, month - 1, date)).toISOString().slice(0, 10);
};

/** What to tell the admin when a request fails. */
const errorMessage = (error: unknown, fallback: string): string => {
  if (isAxiosError(error)) {
    if (!error.response) {
      return "Couldn't reach the server. Check the connection and try again.";
    }
    if (error.response.status === 403) {
      return "Only administrators can manage API keys.";
    }
    const message = error.response.data?.error;
    if (typeof message === "string" && message) return message;
  }
  return fallback;
};

// Class lists. Each sets a property (height, font size) once: two utilities
// for one property, such as h-10 and h-11, apply in stylesheet order, not in
// the order written.
const fieldBase =
  "h-11 w-full min-w-0 rounded-xl border border-line bg-white px-4 text-ink outline-none transition-colors placeholder:text-muted/70 hover:border-brand/50 focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:cursor-not-allowed disabled:bg-sidebar disabled:text-muted";
const inputClass = `${fieldBase} text-sm`;
const selectClass =
  "h-11 w-full min-w-0 appearance-none rounded-xl border border-line bg-white pl-4 pr-10 text-sm text-ink outline-none transition-colors hover:border-brand/50 focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:cursor-not-allowed disabled:bg-sidebar disabled:text-muted";

export default function ApiKeysPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ key: string; apiKey: ApiKey } | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    getApiKeys()
      .then((list) => {
        if (!cancelled) setKeys(list);
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadError(errorMessage(error, "The API keys couldn't be loaded."));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [reloads]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const activeCount = keys?.filter((k) => k.status === "active").length ?? 0;

  return (
    <div className="flex min-h-screen min-w-0 overflow-x-hidden bg-page text-ink">
      <Sidebar active="API Keys" isOpen={sidebarOpen} onToggle={setSidebarOpen} />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar title="API Keys" onMenuToggle={() => setSidebarOpen(true)} />

        <main className="min-w-0 flex-1 bg-page p-4 sm:p-6">
          <div className="mx-auto max-w-screen-2xl space-y-6">
            {/* Heading */}
            <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wider text-brand">
                  System
                </p>
                <h1 className="mt-1 text-xl font-semibold tracking-tight text-ink sm:text-2xl">
                  Third-party API keys
                </h1>
                <p className="mt-1 max-w-3xl text-sm text-muted">
                  A key lets another organisation's system read station data
                  through the data API. Each key reads only the stations you
                  choose, and stops working the moment you revoke it. Give a
                  key to a user account and they find it under My API Key.
                </p>
              </div>

              <div className="flex flex-wrap gap-3">
                <a
                  href={GUIDE_PATH}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={secondaryButton}
                >
                  <BookOpen className="h-4 w-4" />
                  API guide
                  <ExternalLink className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
                <button
                  type="button"
                  onClick={() => setCreating(true)}
                  className={primaryButton}
                >
                  <Plus className="h-4 w-4" />
                  Create key
                </button>
              </div>
            </div>

            {/* Keys */}
            <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-[#F8FBFE] px-4 py-4 sm:px-5">
                <div>
                  <h2 className="text-base font-semibold text-ink">Keys</h2>
                  <p className="mt-1 text-xs text-muted">
                    Newest first. Times are Malaysian time.
                  </p>
                </div>
                {keys && keys.length > 0 && (
                  <span className="rounded-full border border-line bg-white px-3 py-1 text-xs font-medium text-brand">
                    {activeCount} active of {keys.length}
                  </span>
                )}
              </div>

              {loadError ? (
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
              ) : keys === null ? (
                <div className="flex min-h-[220px] flex-col items-center justify-center gap-3">
                  <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-brand/20 border-t-brand" />
                  <p className="text-sm text-muted">Loading API keys...</p>
                </div>
              ) : keys.length === 0 ? (
                <div className="flex min-h-[260px] flex-col items-center justify-center px-5 py-10 text-center">
                  <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-line bg-sidebar">
                    <KeyRound className="h-8 w-8 text-brand" />
                  </div>
                  <h3 className="mb-2 text-lg font-semibold text-ink">No API keys yet</h3>
                  <p className="max-w-md text-sm leading-relaxed text-muted">
                    Create a key when another organisation needs to read station
                    data from their own system.
                  </p>
                </div>
              ) : (
                <div className="w-full overflow-x-auto">
                  <table className="w-full min-w-[980px] text-left text-sm text-ink">
                    <thead className="border-b border-line bg-sidebar">
                      <tr>
                        {["Name", "Key", "Stations", "Last day", "Last used", "Created", "Status", "Action"].map(
                          (heading) => (
                            <th
                              key={heading}
                              scope="col"
                              className="whitespace-nowrap px-4 py-3.5 text-xs font-semibold uppercase tracking-wide text-[#466982]"
                            >
                              {heading}
                            </th>
                          ),
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {keys.map((apiKey) => (
                        <KeyRow
                          key={apiKey.id}
                          apiKey={apiKey}
                          onRevoke={() => setRevoking(apiKey)}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </main>
      </div>

      {creating && (
        <CreateKeyDialog
          onCancel={() => setCreating(false)}
          onCreated={({ key, apiKey }) => {
            setCreating(false);
            setKeys((list) => [apiKey, ...(list ?? [])]);
            if (key !== null) setCreated({ key, apiKey });
            else {
              setToast(
                `${apiKey.account?.name ?? apiKey.name} can now see the key under My API Key`,
              );
            }
          }}
        />
      )}

      {created && <NewKeyDialog created={created} onDone={() => setCreated(null)} />}

      {revoking && (
        <RevokeDialog
          apiKey={revoking}
          onCancel={() => setRevoking(null)}
          onRevoked={(updated) => {
            setRevoking(null);
            setKeys((list) => (list ?? []).map((k) => (k.id === updated.id ? updated : k)));
            setToast(`${updated.name}'s key is revoked`);
          }}
        />
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-6 right-6 z-[1080] rounded-xl bg-ink px-4 py-2.5 text-sm text-white shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

function KeyRow({ apiKey, onRevoke }: { apiKey: ApiKey; onRevoke: () => void }) {
  return (
    <tr className="bg-white align-top transition-colors even:bg-[#F8FBFD] hover:bg-[#EAF4FB]">
      <td className="min-w-[11rem] max-w-[16rem] px-4 py-3.5 font-medium text-ink">
        <span className="break-words">{apiKey.name}</span>
        {apiKey.account && (
          <span
            title={`${apiKey.account.name} sees this key under My API Key`}
            className="mt-1 flex items-start gap-1.5 text-xs font-normal text-muted"
          >
            <UserRound className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-all">
              <span className="sr-only">Given to the account </span>
              {apiKey.account.email}
              {!apiKey.account.isActive && " (deactivated)"}
            </span>
          </span>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3.5">
        <code className="rounded-md bg-sidebar px-1.5 py-0.5 font-mono text-xs text-ink">
          {apiKey.keyPrefix}…
        </code>
      </td>
      <td className="px-4 py-3.5 text-ink">
        {apiKey.allStations ? (
          "All stations"
        ) : (
          <ul className="space-y-0.5">
            {apiKey.stations.map((station) => (
              <li key={station.id} title={station.name ?? undefined} className="whitespace-nowrap">
                {station.code ?? <span className="italic text-muted">Deleted station</span>}
              </li>
            ))}
          </ul>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3.5 text-muted">
        {apiKey.lastDay ? formatDay(apiKey.lastDay) : "No end date"}
      </td>
      <td className="whitespace-nowrap px-4 py-3.5 text-muted">
        {apiKey.lastUsedAt ? formatTime(apiKey.lastUsedAt) : "Never"}
      </td>
      <td className="whitespace-nowrap px-4 py-3.5 text-muted">
        {formatDate(apiKey.createdAt)}
      </td>
      <td className="whitespace-nowrap px-4 py-3.5">
        <KeyStatusChip status={apiKey.status} />
        {apiKey.status === "revoked" && apiKey.revokedAt && (
          <span className="mt-1 block text-xs text-muted">{formatTime(apiKey.revokedAt)}</span>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-3.5">
        {apiKey.status === "active" ? (
          <button
            type="button"
            onClick={onRevoke}
            aria-label={`Revoke ${apiKey.name}'s key`}
            className="inline-flex h-9 items-center justify-center rounded-lg border border-red-200 bg-white px-3 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
          >
            Revoke
          </button>
        ) : (
          <span className="text-xs text-muted">—</span>
        )}
      </td>
    </tr>
  );
}

function CreateKeyDialog({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (result: { key: string | null; apiKey: ApiKey }) => void;
}) {
  const titleId = useId();
  const nameId = useId();
  const nameHintId = useId();
  const accountId = useId();
  const accountHintId = useId();
  const scopeName = useId();
  const lastDayId = useId();
  const lastDayHintId = useId();
  const noEndDateId = useId();

  const [today] = useState(malaysianToday);
  const [name, setName] = useState("");
  const [allStations, setAllStations] = useState(true);
  const [chosen, setChosen] = useState<string[]>([]);
  const [lastDay, setLastDay] = useState(() => aYearAfter(today));
  const [noEndDate, setNoEndDate] = useState(false);
  const [stations, setStations] = useState<Device[] | null>(null);
  const [stationsError, setStationsError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<KeyAccountChoice[] | null>(null);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  /** The account to give the key to; "": none. */
  const [userId, setUserId] = useState("");
  /** The name as filled in from the chosen account, until it is edited. */
  const [nameFromAccount, setNameFromAccount] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getKeyAccounts()
      .then((list) => {
        if (!cancelled) setAccounts(list);
      })
      .catch((err) => {
        if (!cancelled) setAccountsError(errorMessage(err, "The accounts couldn't be loaded."));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Picks the account, and fills in the name from it unless one was typed. */
  const chooseAccount = (id: string) => {
    setUserId(id);
    if (name.trim() && name !== nameFromAccount) return;
    const account = accounts?.find((a) => a.id === id) ?? null;
    setName(account?.name ?? "");
    setNameFromAccount(account?.name ?? null);
  };

  useEffect(() => {
    let cancelled = false;
    // The list endpoint pages 10 at a time unless asked for more.
    getDevices({ limit: 1000 })
      .then((data) => {
        if (cancelled) return;
        const list: Device[] = [...(data?.devices ?? [])];
        list.sort((a, b) => a.deviceCode.localeCompare(b.deviceCode));
        setStations(list);
      })
      .catch((err) => {
        if (!cancelled) setStationsError(errorMessage(err, "The stations couldn't be loaded."));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleStation = (id: string) =>
    setChosen((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setError("Enter who the key is for.");
    if (!allStations && chosen.length === 0) {
      return setError("Choose at least one station, or All stations.");
    }
    if (!noEndDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay)) {
        return setError("Enter the last day the key works, or tick No end date.");
      }
      if (lastDay < today) return setError("The last day has already passed.");
    }

    setError(null);
    setSaving(true);
    try {
      onCreated(
        await createApiKey({
          name: trimmed,
          allStations,
          stationIds: allStations ? [] : chosen,
          lastDay: noEndDate ? null : lastDay,
          userId: userId || null,
        }),
      );
    } catch (err) {
      setError(errorMessage(err, "The key wasn't created. Please try again."));
      setSaving(false);
    }
  };

  const dismiss = saving ? undefined : onCancel;

  return (
    <Modal labelledBy={titleId} onDismiss={dismiss}>
      <form onSubmit={submit} noValidate>
        <ModalHeader titleId={titleId} title="Create an API key" onClose={dismiss} />

        <div className="space-y-6 px-5 py-5">
          {/* Name */}
          <div>
            <label htmlFor={nameId} className="mb-2 block text-sm font-semibold text-ink">
              Who is it for?
            </label>
            <input
              id={nameId}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={255}
              autoComplete="off"
              autoFocus
              aria-describedby={nameHintId}
              placeholder="Organisation and team"
              className={inputClass}
            />
            <p id={nameHintId} className="mt-1.5 text-xs text-muted">
              Shown in the list of keys and in the audit log.
            </p>
          </div>

          {/* Account */}
          <div>
            <label htmlFor={accountId} className="mb-2 block text-sm font-semibold text-ink">
              Give it to a user account{" "}
              <span className="font-normal text-muted">(optional)</span>
            </label>
            <div className="relative">
              <select
                id={accountId}
                value={userId}
                onChange={(e) => chooseAccount(e.target.value)}
                disabled={accounts === null}
                aria-describedby={accountHintId}
                className={selectClass}
              >
                <option value="">
                  {accounts === null && !accountsError
                    ? "Loading accounts..."
                    : "No account: I'll send the key myself"}
                </option>
                {accounts?.map((account) => (
                  <option key={account.id} value={account.id} disabled={account.hasWorkingKey}>
                    {account.name} ({account.email})
                    {account.hasWorkingKey ? " · already has a key" : ""}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
            </div>
            <p id={accountHintId} className="mt-1.5 text-xs text-muted">
              {userId
                ? "They find the key under My API Key when they sign in, and can copy it any time. It isn't shown to you."
                : "With no account, the key is shown to you once, for you to send them."}
            </p>
            {accountsError && (
              <p role="alert" className="mt-1.5 text-xs text-red-700">
                {accountsError} You can still create a key with no account.
              </p>
            )}
          </div>

          {/* Stations */}
          <fieldset>
            <legend className="mb-2 block text-sm font-semibold text-ink">
              Stations it may read
            </legend>
            <div className="space-y-2">
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line px-4 py-3 transition-colors hover:bg-sidebar has-[:checked]:border-brand has-[:checked]:bg-brand-light/40">
                <input
                  type="radio"
                  name={scopeName}
                  checked={allStations}
                  onChange={() => setAllStations(true)}
                  className="mt-0.5 h-4 w-4 accent-brand"
                />
                <span>
                  <span className="block text-sm font-medium text-ink">All stations</span>
                  <span className="block text-xs text-muted">Including stations added later.</span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line px-4 py-3 transition-colors hover:bg-sidebar has-[:checked]:border-brand has-[:checked]:bg-brand-light/40">
                <input
                  type="radio"
                  name={scopeName}
                  checked={!allStations}
                  onChange={() => setAllStations(false)}
                  className="mt-0.5 h-4 w-4 accent-brand"
                />
                <span className="block text-sm font-medium text-ink">Only the stations I choose</span>
              </label>
            </div>

            {!allStations && (
              <div className="mt-3">
                {stationsError ? (
                  <p role="alert" className="text-sm text-red-700">
                    {stationsError}
                  </p>
                ) : stations === null ? (
                  <p className="text-sm text-muted">Loading stations...</p>
                ) : stations.length === 0 ? (
                  <p className="text-sm text-muted">There are no stations yet.</p>
                ) : (
                  <div
                    role="group"
                    aria-label="Choose stations"
                    className="max-h-56 divide-y divide-line overflow-y-auto rounded-xl border border-line"
                  >
                    {stations.map((station) => (
                      <label
                        key={station.id}
                        className="flex cursor-pointer items-center gap-3 px-4 py-2.5 transition-colors hover:bg-sidebar"
                      >
                        <input
                          type="checkbox"
                          checked={chosen.includes(station.id)}
                          onChange={() => toggleStation(station.id)}
                          className="h-4 w-4 shrink-0 accent-brand"
                        />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium text-ink">
                            {station.deviceCode}
                          </span>
                          <span className="block truncate text-xs text-muted">
                            {station.name}
                            {station.status !== "active" && ` · ${station.status}`}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
          </fieldset>

          {/* Last day */}
          <div>
            <label htmlFor={lastDayId} className="mb-2 block text-sm font-semibold text-ink">
              Last day
            </label>
            <input
              id={lastDayId}
              type="date"
              value={noEndDate ? "" : lastDay}
              min={today}
              disabled={noEndDate}
              onChange={(e) => setLastDay(e.target.value)}
              aria-describedby={lastDayHintId}
              className={`${inputClass} sm:max-w-[14rem]`}
            />
            <p id={lastDayHintId} className="mt-1.5 text-xs text-muted">
              The key stops working at midnight at the end of this day,
              Malaysian time.
            </p>
            <div className="mt-3 flex items-center gap-2.5">
              <input
                id={noEndDateId}
                type="checkbox"
                checked={noEndDate}
                onChange={(e) => setNoEndDate(e.target.checked)}
                className="h-4 w-4 accent-brand"
              />
              <label htmlFor={noEndDateId} className="cursor-pointer text-sm text-ink">
                No end date: the key works until you revoke it
              </label>
            </div>
          </div>

          {error && (
            <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </p>
          )}
        </div>

        <div className={modalFooter}>
          <button type="button" onClick={onCancel} disabled={saving} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={saving} className={primaryButton}>
            <KeyRound className="h-4 w-4" />
            {saving ? "Creating..." : "Create key"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Shows a new key: the only time anyone sees it. */
function NewKeyDialog({
  created,
  onDone,
}: {
  created: { key: string; apiKey: ApiKey };
  onDone: () => void;
}) {
  const titleId = useId();
  const keyFieldId = useId();
  const keyField = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [warned, setWarned] = useState(false);
  const { apiKey } = created;
  const guideUrl = `${window.location.origin}${GUIDE_PATH}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(created.key);
      setCopied(true);
      setCopyFailed(false);
    } catch {
      // No clipboard access (e.g. a plain-http address): select the key so
      // Ctrl+C copies it.
      keyField.current?.select();
      setCopyFailed(true);
    }
  };

  const done = () => {
    if (copied || warned) onDone();
    else setWarned(true);
  };

  return (
    <Modal labelledBy={titleId}>
      <ModalHeader titleId={titleId} title={`Copy the key for ${apiKey.name}`} />

      <div className="space-y-5 px-5 py-5">
        <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            This is the only time the key is shown. Copy it now and send it to
            them privately. If it is lost, revoke it and create a new one.
          </p>
        </div>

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
              value={created.key}
              onFocus={(e) => e.target.select()}
              spellCheck={false}
              className={`${fieldBase} font-mono text-xs`}
            />
            <button type="button" onClick={copy} autoFocus className={`${buttonBase} h-11 shrink-0 ${primaryLook}`}>
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <p role="status" className="mt-1.5 min-h-[1rem] text-xs text-muted">
            {copyFailed
              ? "Couldn't copy automatically. The key is selected: press Ctrl+C (or ⌘C) to copy it."
              : copied
                ? "The key is on your clipboard."
                : ""}
          </p>
        </div>

        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl border border-line bg-sidebar/60 px-4 py-3 text-sm">
          <dt className="text-muted">Stations</dt>
          <dd className="min-w-0 break-words text-ink">
            {apiKey.allStations
              ? "All stations"
              : apiKey.stations.map((s) => s.code ?? "Deleted station").join(", ")}
          </dd>
          <dt className="text-muted">Last day</dt>
          <dd className="text-ink">{apiKey.lastDay ? formatDay(apiKey.lastDay) : "No end date"}</dd>
          <dt className="text-muted">Guide</dt>
          <dd className="min-w-0 break-all">
            <a
              href={GUIDE_PATH}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-brand underline-offset-2 hover:underline"
            >
              {guideUrl}
            </a>
          </dd>
        </dl>
        <p className="text-xs text-muted">
          Send them the guide's address too: it explains how to use the key.
        </p>

        {warned && !copied && (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            You haven't copied the key, and it can't be shown again. Close anyway?
          </p>
        )}
      </div>

      <div className={modalFooter}>
        <button type="button" onClick={done} className={copied ? primaryButton : secondaryButton}>
          {copied ? "Done" : warned ? "Close without copying" : "Close"}
        </button>
      </div>
    </Modal>
  );
}

function RevokeDialog({
  apiKey,
  onCancel,
  onRevoked,
}: {
  apiKey: ApiKey;
  onCancel: () => void;
  onRevoked: (updated: ApiKey) => void;
}) {
  const titleId = useId();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const revoke = async () => {
    setError(null);
    setSaving(true);
    try {
      onRevoked(await revokeApiKey(apiKey.id));
    } catch (err) {
      setError(errorMessage(err, "The key wasn't revoked. Please try again."));
      setSaving(false);
    }
  };

  const dismiss = saving ? undefined : onCancel;

  return (
    <Modal labelledBy={titleId} onDismiss={dismiss}>
      <ModalHeader titleId={titleId} title="Revoke this key?" onClose={dismiss} />
      <div className="space-y-4 px-5 py-5 text-sm text-ink">
        <p>
          <span className="font-semibold">{apiKey.name}</span>'s key{" "}
          <code className="rounded-md bg-sidebar px-1.5 py-0.5 font-mono text-xs">{apiKey.keyPrefix}…</code>{" "}
          stops working straight away.
        </p>
        <p className="text-muted">
          This can't be undone. To give them access again, create a new key.
        </p>
        {error && (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-700">
            {error}
          </p>
        )}
      </div>
      <div className={modalFooter}>
        <button type="button" onClick={onCancel} disabled={saving} autoFocus className={secondaryButton}>
          Cancel
        </button>
        <button type="button" onClick={revoke} disabled={saving} className={dangerButton}>
          {saving ? "Revoking..." : "Revoke key"}
        </button>
      </div>
    </Modal>
  );
}
