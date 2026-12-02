import {
  getUsersListQueryKey,
  getUsersLoginsQueryKey,
  usersCreate,
  usersEndLogin,
  usersEndLogins,
  useUsersLogins,
  usersRemove,
  usersUpdate,
  useUsersList,
  type Account,
  type LoginSession,
} from "@outpost/api-client";
import { ago, toast } from "@outpost/ui/outpost.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useMe } from "../../app/auth";
import { Dialog } from "../../app/Dialog";
import { RowActions } from "../../app/RowActions";
import { Screen } from "../../app/Screen";
import { Badge, Banner, Icon } from "../../ui/outpost";
import { Activity } from "./Activity";
import "./users.css";

/** Users: the accounts that can open Outpost (admins only). */
export function UsersScreen() {
  const { isAdmin } = useMe();
  return (
    <Screen module="users" title="Users">
      {isAdmin ? (
        <AdminView />
      ) : (
        <Banner tone="info" title="Admins only">
          Only an admin can see and change the accounts. Your own password is in the account button at the top.
        </Banner>
      )}
    </Screen>
  );
}

/** Two tabs: the accounts, and who logged in and what was done. */
function AdminView() {
  const [tab, setTab] = useState<"accounts" | "activity">("accounts");
  const id = useId();
  const tabs = [
    ["accounts", "Accounts"],
    ["activity", "Activity"],
  ] as const;
  return (
    <div className="vstack users-tabs">
      <div className="tabs" role="tablist" aria-label="Users">
        {tabs.map(([t, label]) => (
          <button
            key={t}
            type="button"
            role="tab"
            className="tab"
            id={`${id}-tab-${t}`}
            aria-controls={`${id}-panel`}
            aria-selected={tab === t}
            onClick={() => setTab(t)}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${tab}`}>
        {tab === "accounts" ? <Accounts /> : <Activity />}
      </div>
    </div>
  );
}

type Editing = { kind: "add" } | { kind: "password"; account: Account } | { kind: "logins"; account: Account } | null;

function Accounts() {
  const qc = useQueryClient();
  const { user: me } = useMe();
  const list = useUsersList();
  const [editing, setEditing] = useState<Editing>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: getUsersListQueryKey() });

  const change = useMutation({
    mutationFn: ({ a, role }: { a: Account; role: "admin" | "user" }) => usersUpdate(a.id, { role }),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (a: Account) => usersRemove(a.id),
    onSuccess: (_, a) => toast(`${a.username} deleted.`),
    onSettled: refresh,
  });
  const error = change.error ?? remove.error;
  const accounts = list.data ?? [];

  return (
    <div className="users vstack">
      <div className="users-bar">
        <p className="body-sm fg2">
          Everyone needs an account to open Outpost. <b>Admins</b> can also start and stop modules, block devices,
          delete shared data and manage these accounts; <b>users</b> can do everything else.
        </p>
        <button type="button" className="btn btn-primary" onClick={() => setEditing({ kind: "add" })}>
          <Icon name="plus" />
          Add user
        </button>
      </div>

      {list.error && (
        <Banner tone="crit" title="Could not load the accounts">
          {list.error.message}
        </Banner>
      )}
      {error && (
        <Banner tone="crit" title="Did not work">
          {error.message}
        </Banner>
      )}

      <ul className="list users-list">
        {accounts.map((a) => (
          <li key={a.id}>
            <div className="row-actions">
              <div className="row static has-mono">
                <span className="monogram" aria-hidden="true">
                  {a.username.slice(0, 2).toUpperCase()}
                </span>
                <span className="row-main">
                  <span className="row-title">
                    {a.username}
                    {a.id === me.id && <span className="users-you label"> · you</span>}
                  </span>
                  <span className="row-meta">{a.createdAt ? `Added ${ago(a.createdAt)}` : ""}</span>
                </span>
                <Badge state={a.role === "admin" ? "info" : "off"} className="badge-sm">
                  {a.role === "admin" ? "Admin" : "User"}
                </Badge>
              </div>
              <RowActions
                title={a.username}
                actions={[
                  {
                    key: "role",
                    icon: "users",
                    label: a.role === "admin" ? "Make a user" : "Make an admin",
                    name: `Role of ${a.username}`,
                    disabled: change.isPending,
                    onClick: () => change.mutate({ a, role: a.role === "admin" ? "user" : "admin" }),
                    inline: (
                      <select
                        className="select users-role"
                        aria-label={`Role of ${a.username}`}
                        value={a.role}
                        disabled={change.isPending}
                        onChange={(e) => change.mutate({ a, role: e.target.value as "admin" | "user" })}
                      >
                        <option value="user">User</option>
                        <option value="admin">Admin</option>
                      </select>
                    ),
                  },
                  {
                    key: "logins",
                    icon: "list",
                    label: "Logins",
                    name: `Where ${a.username} is logged in`,
                    onClick: () => setEditing({ kind: "logins", account: a }),
                  },
                  {
                    key: "password",
                    icon: "edit",
                    label: "New password",
                    name: `New password for ${a.username}`,
                    onClick: () => setEditing({ kind: "password", account: a }),
                  },
                  {
                    key: "delete",
                    icon: "trash",
                    label: "Delete",
                    name: `Delete ${a.username}`,
                    title: a.id === me.id ? "You can't delete your own account" : undefined,
                    crit: true,
                    disabled: a.id === me.id || remove.isPending,
                    onClick: () => window.confirm(`Delete the account "${a.username}"? It is logged out at once.`) && remove.mutate(a),
                  },
                ]}
              />
            </div>
          </li>
        ))}
      </ul>

      {editing?.kind === "add" && <AddDialog onClose={() => setEditing(null)} onSaved={refresh} />}
      {editing?.kind === "password" && <PasswordDialog account={editing.account} onClose={() => setEditing(null)} />}
      {editing?.kind === "logins" && <LoginsDialog account={editing.account} onClose={() => setEditing(null)} />}
    </div>
  );
}

function AddDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"admin" | "user">("user");
  const id = useId();
  const save = useMutation({
    mutationFn: () => usersCreate({ username, password, role }),
    onSuccess: (a) => {
      onSaved();
      onClose();
      toast(`${a.username} added. Give them the password.`);
    },
  });
  return (
    <Dialog
      title="Add user"
      onClose={onClose}
      onSubmit={() => save.mutate()}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending || !username.trim() || password.length < 8}>
            Add
          </button>
        </>
      }
    >
      <div className="field">
        <label className="label" htmlFor={`${id}-u`}>
          User name
        </label>
        <input id={`${id}-u`} className="input" autoComplete="off" autoFocus required maxLength={32} value={username} onChange={(e) => setUsername(e.target.value)} />
        <span className="help">Letters, digits, dots, dashes or underscores.</span>
      </div>
      <div className="field">
        <label className="label" htmlFor={`${id}-p`}>
          Password (at least 8 characters)
        </label>
        <input id={`${id}-p`} className="input" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <div className="field">
        <label className="label" htmlFor={`${id}-r`}>
          Role
        </label>
        <select id={`${id}-r`} className="select" value={role} onChange={(e) => setRole(e.target.value as "admin" | "user")}>
          <option value="user">User: uses every screen</option>
          <option value="admin">Admin: also controls Outpost and manages accounts</option>
        </select>
      </div>
      {save.error && (
        <Banner tone="crit" title="Not added">
          {save.error.message}
        </Banner>
      )}
    </Dialog>
  );
}

function PasswordDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const [password, setPassword] = useState("");
  const id = useId();
  const save = useMutation({
    mutationFn: () => usersUpdate(account.id, { password }),
    onSuccess: () => {
      onClose();
      toast(`New password set. ${account.username} is logged out everywhere.`);
    },
  });
  return (
    <Dialog
      title={`New password for ${account.username}`}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending || password.length < 8}>
            Set password
          </button>
        </>
      }
    >
      <div className="field">
        <label className="label" htmlFor={`${id}-p`}>
          New password (at least 8 characters)
        </label>
        <input id={`${id}-p`} className="input" type="password" autoComplete="new-password" autoFocus required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      {save.error && (
        <Banner tone="crit" title="Not set">
          {save.error.message}
        </Banner>
      )}
    </Dialog>
  );
}

/** Where an account is logged in, with a log out per browser or device and for all of them. */
function LoginsDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const qc = useQueryClient();
  const { user: me } = useMe();
  const own = account.id === me.id;
  const logins = useUsersLogins(account.id, { query: { refetchInterval: 30_000 } });
  const refresh = () => void qc.invalidateQueries({ queryKey: getUsersLoginsQueryKey(account.id) });
  const end = useMutation({
    mutationFn: (l: LoginSession) => usersEndLogin(account.id, l.ref),
    onSuccess: (_, l) => toast(`${l.device} is logged out.`),
    onSettled: refresh,
  });
  const endAll = useMutation({
    mutationFn: () => usersEndLogins(account.id),
    onSuccess: () => toast(own ? "Logged out everywhere else." : `${account.username} is logged out everywhere.`),
    onSettled: refresh,
  });
  const list = logins.data ?? [];
  const others = list.filter((l) => !l.current);
  const error = logins.error ?? end.error ?? endAll.error;
  return (
    <Dialog
      title={`Logins of ${account.username}`}
      scroll
      onClose={onClose}
      actions={
        <>
          <button
            type="button"
            className="btn btn-crit"
            disabled={endAll.isPending || others.length === 0}
            onClick={() => endAll.mutate()}
          >
            <Icon name="power" />
            {own ? "Log out everywhere else" : "Log out everywhere"}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <p className="body-sm fg2">
        Every browser or device logged in with this account. Log out one you don't know, or a lost phone; it needs the
        password to come back.
      </p>
      {error && (
        <Banner tone="crit" title="Did not work">
          {error.message}
        </Banner>
      )}
      {logins.isSuccess && list.length === 0 ? (
        <p className="help">Not logged in anywhere.</p>
      ) : (
        <ul className="list users-logins">
          {list.map((l) => (
            <li key={l.ref}>
              <div className="row-actions">
                <div className="row static">
                  <span className="row-main">
                    <span className="row-title">
                      {l.device}
                      {l.current && <span className="users-you label"> · this browser</span>}
                    </span>
                    <span className="row-meta">
                      {[l.ip, l.lastSeen ? `active ${ago(l.lastSeen)}` : null, l.createdAt ? `logged in ${ago(l.createdAt)}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-icon"
                  aria-label={`Log out ${l.device}`}
                  title={l.current ? "Use Log out in the account button for this browser" : "Log out"}
                  disabled={l.current || end.isPending}
                  onClick={() => end.mutate(l)}
                >
                  <Icon name="power" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
