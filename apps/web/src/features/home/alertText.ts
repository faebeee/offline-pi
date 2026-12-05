import type { AttentionItem } from "@outpost/api-client";
import { formatDate, formatNumber, useT } from "../../app/i18n";
import { homeMessages } from "./messages";

/** The sentence for an item of core's digest. */
export function useAlertText() {
  const t = useT(homeMessages);
  return (a: AttentionItem): string => {
    switch (a.kind) {
      case "supplies.expired":
      case "supplies.expiring":
      case "supplies.low":
      case "board.needs":
        return t(a.kind, { count: a.value });
      case "supplies.water":
        return t(a.kind, { days: formatNumber(a.value, undefined, { maximumFractionDigits: 1 }) });
      case "mission.active":
        return t(a.kind, { name: a.name ?? "" });
      case "mission.soon":
        return t(a.kind, { name: a.name ?? "", when: a.at ? formatDate(a.at, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "" });
      default:
        return t(a.kind, { value: a.value });
    }
  };
}
