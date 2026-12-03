import { getUsersActivityLogQueryKey, usersActivityLog, useUsersList, type ActivityEntryView, type UsersActivityLogParams } from "@outpost/api-client";
import { utcDateTime } from "@outpost/ui/outpost.js";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Badge, Banner, Icon } from "../../ui/outpost";
import { useT, type T } from "../../app/i18n";
import { usersMessages } from "./messages";

/** The areas to filter by: the first part of an action. */
const AREAS = ["", "auth", "users", "files", "board", "notes", "missions", "supplies", "maps", "network", "modules", "sync", "library", "connect", "assistant", "system"] as const;

type UT = T<(typeof usersMessages)["en"]>;

/** What an entry says, after the account's name. */
function what(t: UT, e: ActivityEntryView): string {
  const key = `act.${e.action}`;
  if (key in usersMessages.en) return t(key as "act.auth.login", { t: e.target });
  return `${e.action} ${e.target}`.trim();
}

/** Who: the account's name, or the scripts on the Pi. */
const who = (t: UT, e: ActivityEntryView) => (!e.actor ? "" : e.actor.id === "local" ? t("piScripts") : e.actor.name);

/** Who logged in and what was done: the newest first, older ones on request. */
export function Activity() {
  const t = useT(usersMessages);
  const accounts = useUsersList();
  const [actor, setActor] = useState("");
  const [area, setArea] = useState("");
  const id = useId();
  const params: UsersActivityLogParams = { limit: 100, ...(actor ? { actor } : {}), ...(area ? { area } : {}) };
  const log = useInfiniteQuery({
    queryKey: getUsersActivityLogQueryKey(params),
    queryFn: ({ pageParam, signal }) => usersActivityLog({ ...params, ...(pageParam ? { before: pageParam } : {}) }, { signal }),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.more ? last.entries[last.entries.length - 1]?.seq : undefined),
    refetchInterval: 30_000,
  });
  const entries = log.data?.pages.flatMap((p) => p.entries) ?? [];

  return (
    <div className="users vstack">
      <div className="users-bar">
        <p className="body-sm fg2">{t("activityIntro")}</p>
      </div>
      <div className="users-filters">
        <div className="field">
          <label className="label" htmlFor={`${id}-actor`}>
            {t("account")}
          </label>
          <select id={`${id}-actor`} className="select" value={actor} onChange={(e) => setActor(e.target.value)}>
            <option value="">{t("everyone")}</option>
            {(accounts.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.username}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor={`${id}-area`}>
            {t("area")}
          </label>
          <select id={`${id}-area`} className="select" value={area} onChange={(e) => setArea(e.target.value)}>
            {AREAS.map((v) => (
              <option key={v} value={v}>
                {t(`area.${v}`)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {log.error && (
        <Banner tone="crit" title={t("activityFailed")}>
          {log.error.message}
        </Banner>
      )}

      {log.isSuccess && entries.length === 0 ? (
        <div className="empty">
          <Icon name="list" />
          <p className="empty-title">{t("nothingYet")}</p>
          <p>{actor || area ? t("noMatch") : t("appearHere")}</p>
        </div>
      ) : (
        <ul className="list users-activity" aria-busy={log.isFetching}>
          {entries.map((e) => {
            const name = who(t, e);
            const failed = e.action === "auth.login-failed";
            return (
              <li key={e.seq}>
                <div className="row static">
                  <span className="row-main">
                    <span className="row-title">
                      {name && <b>{name} </b>}
                      {what(t, e)}
                    </span>
                    <span className="row-meta">
                      {[utcDateTime(e.at), e.ip, e.count > 1 ? t("times", { count: e.count }) : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {failed && (
                    <Badge state="cau" className="badge-sm">
                      {t("failed")}
                    </Badge>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {log.hasNextPage && (
        <button type="button" className="btn" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
          {log.isFetchingNextPage ? t("loading") : t("older")}
        </button>
      )}
    </div>
  );
}
