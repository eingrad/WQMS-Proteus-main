import type { ApiKeyStatus } from "../../services/api-keys.service";
import { STATUS_STYLE } from "./keyDisplay";

/** A key's status: Active, Expired or Revoked. */
export default function KeyStatusChip({ status }: { status: ApiKeyStatus }) {
  const style = STATUS_STYLE[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${style.chip}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
      {style.label}
    </span>
  );
}
