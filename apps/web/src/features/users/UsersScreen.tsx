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
import { toast } from "@outpost/ui/outpost.js";
import { ago } from "../../app/format";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useMe } from "../../app/auth";
import { Dialog } from "../../app/Dialog";
import { RowActions } from "../../app/RowActions";
import { Screen } from "../../app/Screen";
import { Badge, Banner, Icon } from "../../ui/outpost";
import { Activity } from "./Activity";
import "./users.css";
import { useT } from "../../app/i18n";
import { Rich } from "../../app/Rich";
import { moduleMessages } from "../modules/messages";
import { usersMessages } from "./messages";

/** Users: the accounts that can open Outpost (admins only). */
export function UsersScreen() {
  const t = useT(usersMessages);
  const title = useT(moduleMessages)("label.users");
  const { isAdmin } = useMe();
  return (
    <Screen module="users" title={title}>
      {isAdmin ? (
        <AdminView />
      ) : (
        <Banner tone="info" title={t("adminsOnly")}>
          {t("adminsOnlyBody")}
        </Banner>
      )}
    </Screen>
  );
}

/** Two tabs: the accounts, and who logged in and what was done. */
function AdminView() {
  const t = useT(usersMessages);
  const [tab, setTab] = useState<"accounts" | "activity">("accounts");
  const id = useId();
  const tabs = ["accounts", "activity"] as const;
  return (
    <div className="vstack users-tabs">
      <div className="tabs" role="tablist" aria-label={t("tabs")}>
        {tabs.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            className="tab"
            id={`${id}-tab-${k}`}
            aria-controls={`${id}-panel`}
            aria-selected={tab === k}
            onClick={() => setTab(k)}
          >
            {t(k)}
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
  const t = useT(usersMessages);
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
    onSuccess: (_, a) => toast(t("deleted", { name: a.username })),
    onSettled: refresh,
  });
  const error = change.error ?? remove.error;
  const accounts = list.data ?? [];

  return (
    <div className="users vstack">
      <div className="users-bar">
        <p className="body-sm fg2">
          <Rich text={t("intro")} />
        </p>
        <button type="button" className="btn btn-primary" onClick={() => setEditing({ kind: "add" })}>
          <Icon name="plus" />
          {t("addUser")}
        </button>
      </div>

      {list.error && (
        <Banner tone="crit" title={t("loadFailed")}>
          {list.error.message}
        </Banner>
      )}
      {error && (
        <Banner tone="crit" title={t("didNotWork")}>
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
                    {a.id === me.id && <span className="users-you label">{t("you")}</span>}
                  </span>
                  <span className="row-meta">{a.createdAt ? t("added", { age: ago(a.createdAt) }) : ""}</span>
                </span>
                <Badge state={a.role === "admin" ? "info" : "off"} className="badge-sm">
                  {a.role === "admin" ? t("admin") : t("user")}
                </Badge>
              </div>
              <RowActions
                title={a.username}
                actions={[
                  {
                    key: "role",
                    icon: "users",
                    label: a.role === "admin" ? t("makeUser") : t("makeAdmin"),
                    name: t("roleOf", { name: a.username }),
                    disabled: change.isPending,
                    onClick: () => change.mutate({ a, role: a.role === "admin" ? "user" : "admin" }),
                    inline: (
                      <select
                        className="select users-role"
                        aria-label={t("roleOf", { name: a.username })}
                        value={a.role}
                        disabled={change.isPending}
                        onChange={(e) => change.mutate({ a, role: e.target.value as "admin" | "user" })}
                      >
                        <option value="user">{t("user")}</option>
                        <option value="admin">{t("admin")}</option>
                      </select>
                    ),
                  },
                  {
                    key: "logins",
                    icon: "list",
                    label: t("logins"),
                    name: t("whereLogged", { name: a.username }),
                    onClick: () => setEditing({ kind: "logins", account: a }),
                  },
                  {
                    key: "password",
                    icon: "edit",
                    label: t("newPassword"),
                    name: t("newPasswordFor", { name: a.username }),
                    onClick: () => setEditing({ kind: "password", account: a }),
                  },
                  {
                    key: "delete",
                    icon: "trash",
                    label: t("delete"),
                    name: t("deleteName", { name: a.username }),
                    title: a.id === me.id ? t("cantDeleteSelf") : undefined,
                    crit: true,
                    disabled: a.id === me.id || remove.isPending,
                    onClick: () => window.confirm(t("confirmDelete", { name: a.username })) && remove.mutate(a),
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
  const t = useT(usersMessages);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"admin" | "user">("user");
  const id = useId();
  const save = useMutation({
    mutationFn: () => usersCreate({ username, password, role }),
    onSuccess: (a) => {
      onSaved();
      onClose();
      toast(t("addedToast", { name: a.username }));
    },
  });
  return (
    <Dialog
      title={t("addUser")}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending || !username.trim() || password.length < 8}>
            {t("add")}
          </button>
        </>
      }
    >
      <div className="field">
        <label className="label" htmlFor={`${id}-u`}>
          {t("userName")}
        </label>
        <input id={`${id}-u`} className="input" autoComplete="off" autoFocus required maxLength={32} value={username} onChange={(e) => setUsername(e.target.value)} />
        <span className="help">{t("userNameHelp")}</span>
      </div>
      <div className="field">
        <label className="label" htmlFor={`${id}-p`}>
          {t("passwordMin")}
        </label>
        <input id={`${id}-p`} className="input" type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      <div className="field">
        <label className="label" htmlFor={`${id}-r`}>
          {t("role")}
        </label>
        <select id={`${id}-r`} className="select" value={role} onChange={(e) => setRole(e.target.value as "admin" | "user")}>
          <option value="user">{t("roleUser")}</option>
          <option value="admin">{t("roleAdmin")}</option>
        </select>
      </div>
      {save.error && (
        <Banner tone="crit" title={t("notAdded")}>
          {save.error.message}
        </Banner>
      )}
    </Dialog>
  );
}

function PasswordDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const t = useT(usersMessages);
  const [password, setPassword] = useState("");
  const id = useId();
  const save = useMutation({
    mutationFn: () => usersUpdate(account.id, { password }),
    onSuccess: () => {
      onClose();
      toast(t("passwordSet", { name: account.username }));
    },
  });
  return (
    <Dialog
      title={t("newPasswordFor", { name: account.username })}
      onClose={onClose}
      onSubmit={() => save.mutate()}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" className="btn btn-primary" disabled={save.isPending || password.length < 8}>
            {t("setPassword")}
          </button>
        </>
      }
    >
      <div className="field">
        <label className="label" htmlFor={`${id}-p`}>
          {t("newPasswordMin")}
        </label>
        <input id={`${id}-p`} className="input" type="password" autoComplete="new-password" autoFocus required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      {save.error && (
        <Banner tone="crit" title={t("notSet")}>
          {save.error.message}
        </Banner>
      )}
    </Dialog>
  );
}

/** Where an account is logged in, with a log out per browser or device and for all of them. */
function LoginsDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const t = useT(usersMessages);
  const qc = useQueryClient();
  const { user: me } = useMe();
  const own = account.id === me.id;
  const logins = useUsersLogins(account.id, { query: { refetchInterval: 30_000 } });
  const refresh = () => void qc.invalidateQueries({ queryKey: getUsersLoginsQueryKey(account.id) });
  const end = useMutation({
    mutationFn: (l: LoginSession) => usersEndLogin(account.id, l.ref),
    onSuccess: (_, l) => toast(t("loggedOut", { device: l.device })),
    onSettled: refresh,
  });
  const endAll = useMutation({
    mutationFn: () => usersEndLogins(account.id),
    onSuccess: () => toast(own ? t("loggedOutElse") : t("loggedOutAll", { name: account.username })),
    onSettled: refresh,
  });
  const list = logins.data ?? [];
  const others = list.filter((l) => !l.current);
  const error = logins.error ?? end.error ?? endAll.error;
  return (
    <Dialog
      title={t("loginsOf", { name: account.username })}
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
            {own ? t("logOutElse") : t("logOutAll")}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            {t("close")}
          </button>
        </>
      }
    >
      <p className="body-sm fg2">{t("loginsIntro")}</p>
      {error && (
        <Banner tone="crit" title={t("didNotWork")}>
          {error.message}
        </Banner>
      )}
      {logins.isSuccess && list.length === 0 ? (
        <p className="help">{t("nowhere")}</p>
      ) : (
        <ul className="list users-logins">
          {list.map((l) => (
            <li key={l.ref}>
              <div className="row-actions">
                <div className="row static">
                  <span className="row-main">
                    <span className="row-title">
                      {l.device}
                      {l.current && <span className="users-you label">{t("thisBrowser")}</span>}
                    </span>
                    <span className="row-meta">
                      {[l.ip, l.lastSeen ? t("activeAgo", { age: ago(l.lastSeen) }) : null, l.createdAt ? t("loggedInAgo", { age: ago(l.createdAt) }) : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-icon"
                  aria-label={t("logOutDevice", { device: l.device })}
                  title={l.current ? t("useAccountButton") : t("logOut")}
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
