import { getUsersActivityLogQueryKey, usersActivityLog, useUsersList, type ActivityEntryView, type UsersActivityLogParams } from "@outpost/api-client";
import { utcDateTime } from "@outpost/ui/outpost.js";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Badge, Banner, Icon } from "../../ui/outpost";

/** The areas to filter by: the first part of an action. */
const AREAS: [string, string][] = [
  ["", "Everything"],
  ["auth", "Logins"],
  ["users", "Accounts"],
  ["files", "Files"],
  ["board", "Board"],
  ["notes", "Notes"],
  ["missions", "Missions"],
  ["supplies", "Supplies"],
  ["maps", "Maps"],
  ["network", "Network"],
  ["modules", "Modules"],
  ["sync", "Sync"],
  ["library", "Library"],
  ["connect", "Connect"],
  ["assistant", "Assistant"],
  ["system", "System"],
];

const q = (t: string) => `"${t}"`;

/** What an entry says, after the account's name. */
function what(e: ActivityEntryView): string {
  const t = e.target;
  switch (e.action) {
    case "auth.login":
      return "logged in";
    case "auth.login-failed":
      return `Failed login as ${q(t)}`;
    case "auth.logout":
      return "logged out";
    case "auth.password":
      return "changed their password";
    case "users.create":
      return `added the account ${t}`;
    case "users.role":
      return `changed the role of ${t}`;
    case "users.password":
      return `set a new password for ${t}`;
    case "users.delete":
      return `deleted the account ${t}`;
    case "users.end-login":
      return `ended one login of ${t}`;
    case "users.end-logins":
      return `logged ${t} out everywhere`;
    case "files.upload":
      return `uploaded ${t}`;
    case "files.replace":
      return `replaced ${t}`;
    case "files.folder":
      return `created the folder ${t}`;
    case "files.move":
      return `moved or renamed ${t}`;
    case "files.delete":
      return `deleted ${t} from Files`;
    case "board.delete":
      return `deleted the post ${q(t)}`;
    case "board.pin":
      return `pinned the post ${q(t)}`;
    case "board.unpin":
      return `unpinned the post ${q(t)}`;
    case "notes.delete":
      return `deleted the note ${q(t)}`;
    case "missions.delete":
      return `deleted the mission ${q(t)}`;
    case "supplies.delete":
      return `deleted ${q(t)} from Supplies`;
    case "maps.delete-region":
      return `deleted the map region ${t}`;
    case "maps.delete-place":
      return `deleted the place ${q(t)}`;
    case "network.block":
      return `blocked ${t}`;
    case "network.unblock":
      return `unblocked ${t}`;
    case "network.forget":
      return `forgot the device ${t}`;
    case "network.name":
      return `named the device ${t}`;
    case "modules.start":
      return `started ${t}`;
    case "modules.stop":
      return `stopped ${t}`;
    case "sync.rename":
      return `renamed this outpost to ${q(t)}`;
    case "sync.pair":
      return `paired with ${t}`;
    case "sync.unpair":
      return `unpaired ${t}`;
    case "sync.import":
      return `imported ${t}`;
    case "connect.wifi":
      return `set the Wi-Fi for newcomers to ${q(t)}`;
    case "connect.wifi-hotspot":
      return "set the Wi-Fi for newcomers back to the hotspot";
    case "library.selection":
      return `changed the library's selection (${t})`;
    case "assistant.instructions":
      return "changed the Assistant's instructions";
    case "system.package":
      return `made an install package (${t})`;
    default:
      return `${e.action} ${t}`.trim();
  }
}

/** Who: the account's name, or the scripts on the Pi. */
const who = (e: ActivityEntryView) => (!e.actor ? "" : e.actor.id === "local" ? "The Pi's scripts" : e.actor.name);

/** Who logged in and what was done: the newest first, older ones on request. */
export function Activity() {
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
        <p className="body-sm fg2">
          Who logged in (and failed to), changes to accounts, devices, modules and sync, and what was deleted. Kept on
          the Pi for 180 days, at most 5000 entries.
        </p>
      </div>
      <div className="users-filters">
        <div className="field">
          <label className="label" htmlFor={`${id}-actor`}>
            Account
          </label>
          <select id={`${id}-actor`} className="select" value={actor} onChange={(e) => setActor(e.target.value)}>
            <option value="">Everyone</option>
            {(accounts.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.username}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor={`${id}-area`}>
            Area
          </label>
          <select id={`${id}-area`} className="select" value={area} onChange={(e) => setArea(e.target.value)}>
            {AREAS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
      </div>

      {log.error && (
        <Banner tone="crit" title="Could not load the activity">
          {log.error.message}
        </Banner>
      )}

      {log.isSuccess && entries.length === 0 ? (
        <div className="empty">
          <Icon name="list" />
          <p className="empty-title">Nothing yet</p>
          <p>{actor || area ? "Nothing matches these filters." : "Logins and changes appear here as they happen."}</p>
        </div>
      ) : (
        <ul className="list users-activity" aria-busy={log.isFetching}>
          {entries.map((e) => {
            const name = who(e);
            const failed = e.action === "auth.login-failed";
            return (
              <li key={e.seq}>
                <div className="row static">
                  <span className="row-main">
                    <span className="row-title">
                      {name && <b>{name} </b>}
                      {what(e)}
                    </span>
                    <span className="row-meta">
                      {[utcDateTime(e.at), e.ip, e.count > 1 ? `${e.count} times` : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {failed && (
                    <Badge state="cau" className="badge-sm">
                      Failed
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
          {log.isFetchingNextPage ? "Loading..." : "Show older"}
        </button>
      )}
    </div>
  );
}
