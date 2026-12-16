import { useId, useState } from "react";
import { isAxiosError } from "axios";
import { EyeOff, Power, PowerOff } from "lucide-react";
import { Modal, ModalHeader } from "../common/Modal";
import {
  dangerButton,
  modalFooter,
  primaryButton,
  secondaryButton,
} from "../common/dialogStyles";
import {
  bringBackOnline,
  getOfflineState,
  showAsOffline,
  type OfflineState,
} from "../../services/deviceOffline.service";

/**
 * The Dashboard's "Show as offline" switch and its banner. Render them for
 * the admin role only: the backend refuses everyone else, and to every other
 * role the station simply looks offline (services/deviceOffline.service.ts).
 */

/** A moment in Malaysian time, e.g. "16 Dec 2026, 21:30". */
const formatTime = (iso: string): string =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kuala_Lumpur",
  });

/** What to tell the admin when a switch fails. */
const errorMessage = (error: unknown, fallback: string): string => {
  if (isAxiosError(error)) {
    if (!error.response) {
      return "Couldn't reach the server. Check the connection and try again.";
    }
    if (error.response.status === 403) {
      return "Only the admin role can switch a station offline.";
    }
    // A 4xx answer explains itself (e.g. "Station not found"); a 5xx doesn't
    const message = error.response.data?.error;
    if (error.response.status < 500 && typeof message === "string" && message) {
      return message;
    }
  }
  return fallback;
};

/** The button that opens the confirmation, for the selected station. */
export function OfflineSwitch({
  deviceId,
  deviceName,
  state,
  onChange,
}: {
  deviceId: string;
  deviceName: string;
  state: OfflineState;
  onChange: (state: OfflineState, notice: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className={`${state.offline ? primaryButton : secondaryButton} w-full sm:w-auto`}
      >
        {state.offline ? (
          <Power className="h-4 w-4" aria-hidden="true" />
        ) : (
          <PowerOff className="h-4 w-4" aria-hidden="true" />
        )}
        {state.offline ? "Bring back online" : "Show as offline"}
      </button>

      {confirming && (
        <ConfirmDialog
          deviceId={deviceId}
          deviceName={deviceName}
          state={state}
          onCancel={() => setConfirming(false)}
          onDone={(next, notice) => {
            setConfirming(false);
            onChange(next, notice);
          }}
        />
      )}
    </>
  );
}

function ConfirmDialog({
  deviceId,
  deviceName,
  state,
  onCancel,
  onDone,
}: {
  deviceId: string;
  deviceName: string;
  state: OfflineState;
  onCancel: () => void;
  onDone: (state: OfflineState, notice: string) => void;
}) {
  const titleId = useId();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const goingOffline = !state.offline;

  const confirm = async () => {
    setError(null);
    setSaving(true);
    try {
      if (goingOffline) {
        onDone(
          await showAsOffline(deviceId),
          `${deviceName} is now shown as offline to other users`,
        );
      } else {
        onDone(
          await bringBackOnline(deviceId),
          `${deviceName} is back online for other users`,
        );
      }
    } catch (err) {
      // 409: it was switched meanwhile (another admin, or another tab), so
      // the button was out of date. Show where it stands now.
      if (isAxiosError(err) && err.response?.status === 409) {
        try {
          const fresh = await getOfflineState(deviceId);
          onDone(
            fresh,
            fresh.offline
              ? `${deviceName} was already shown as offline`
              : `${deviceName} was already back online`,
          );
          return;
        } catch {
          // Fall through to the error message
        }
      }
      setError(
        errorMessage(
          err,
          goingOffline
            ? "The station wasn't switched offline. Please try again."
            : "The station wasn't brought back online. Please try again.",
        ),
      );
      setSaving(false);
    }
  };

  const dismiss = saving ? undefined : onCancel;

  return (
    <Modal labelledBy={titleId} onDismiss={dismiss}>
      <ModalHeader
        titleId={titleId}
        title={goingOffline ? `Show ${deviceName} as offline?` : `Bring ${deviceName} back online?`}
        onClose={dismiss}
      />
      <div className="space-y-4 px-5 py-5 text-sm text-ink">
        {goingOffline ? (
          <>
            <p>From now on, everyone except the admin role sees this station as offline, with no data:</p>
            <ul className="list-disc space-y-1 pl-5 text-muted">
              <li>no new readings on the Dashboard, Overview, Analytics or in reports</li>
              <li>none through the third-party data API</li>
              <li>no alerts or email notifications for it</li>
            </ul>
            <p>
              Readings are still saved, and you still see them. When you bring it back online, the
              time it was offline stays hidden from them, like a real outage.
            </p>
          </>
        ) : (
          <>
            <p>Everyone will see its new readings again, and its alerts resume.</p>
            {state.since && (
              <p className="text-muted">
                Readings from {formatTime(state.since)} until now stay hidden from them.
              </p>
            )}
          </>
        )}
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
        <button
          type="button"
          onClick={confirm}
          disabled={saving}
          className={goingOffline ? dangerButton : primaryButton}
        >
          {saving
            ? goingOffline
              ? "Switching off..."
              : "Bringing back..."
            : goingOffline
              ? "Show as offline"
              : "Bring back online"}
        </button>
      </div>
    </Modal>
  );
}

/** The admin's reminder, while the station is shown as offline. */
export function OfflineBanner({ state }: { state: OfflineState }) {
  if (!state.offline || !state.since) return null;
  const by = state.startedBy?.name || state.startedBy?.email;
  return (
    <div className="border-b border-amber-200 bg-amber-50 px-4 py-3 sm:px-6">
      <div className="flex items-start gap-3 text-sm text-amber-900">
        <EyeOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-semibold">
            Shown as offline to other users since {formatTime(state.since)}
            {by ? `, by ${by}` : ""}
          </p>
          <p className="mt-0.5 text-amber-800">
            Everyone else sees no data from this station, and its alerts are paused. Readings are
            still saved, and you still see them here. When you bring it back online, this time stays
            a gap for them.
          </p>
        </div>
      </div>
    </div>
  );
}
