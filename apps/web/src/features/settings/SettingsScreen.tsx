import {
  useSettingsOverview,
  useSettingsSizes,
  type SettingPath,
  type SettingPathSize,
  type SettingSection,
  type SettingVar,
} from "@outpost/api-client";
import { useMemo, useState } from "react";
import { Screen } from "../../app/Screen";
import { Banner, Icon } from "../../ui/outpost";
import { fmtBytes } from "../system/format";
import { Bar, SmBadge } from "../system/parts";
import "./settings.css";
import { useT, type T } from "../../app/i18n";
import { moduleMessages } from "../modules/messages";
import { settingsMessages } from "./messages";

type ST = T<(typeof settingsMessages)["en"]>;

type Show = "all" | "changed";

/** Settings: every .env value with its meaning, the data folders, their drive and size. Read only. */
export function SettingsScreen() {
  const t = useT(settingsMessages);
  const title = useT(moduleMessages)("label.settings");
  const overview = useSettingsOverview({ query: { refetchInterval: 30_000 } });
  // walking a big library takes a while; core keeps the result for 5 min
  const sizes = useSettingsSizes({ query: { refetchInterval: 5 * 60_000, staleTime: 60_000 } });
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("all");
  const data = overview.data;

  const sizeOf = useMemo(() => new Map((sizes.data?.sizes ?? []).map((s) => [s.key, s])), [sizes.data]);
  const sections = useMemo(() => filterSections(data?.sections ?? [], query, show), [data, query, show]);
  const changedCount = (data?.sections ?? []).reduce((n, s) => n + s.vars.filter((v) => v.changed).length, 0);

  const context = data
    ? [data.project ?? t("projectUnknown"), data.version ? `v${data.version}` : null].filter(Boolean).join(" · ")
    : undefined;

  return (
    <Screen module="settings" title={title} context={context}>
      <div className="set">
        {overview.isError && (
          <Banner tone="crit" title={t("loadFailed")}>
            {t("loadFailedBody")}
          </Banner>
        )}
        {data && (
          <Banner tone="info" title={t("readOnly")}>
            {data.source === "env-file" ? (
              <>
                {t("valuesFrom")} <code>{data.envFile}</code>.{" "}
              </>
            ) : (
              <>{t("notReadable")} </>
            )}
            {t("toChange")} <code>./install.sh</code> {t("toChangeEnd")}
          </Banner>
        )}

        {data && (
          <article className="card">
            <div className="card-head">
              <h2 className="h2">{t("dataFolders")}</h2>
              <span className="label">
                {sizes.isFetching ? t("measuring") : sizes.data ? t("folders", { count: data.paths.length }) : ""}
              </span>
            </div>
            <p className="help">{t("foldersHelp")}</p>
            <ul className="list set-paths">
              {data.paths.map((p) => (
                <PathRow key={p.key} path={p} size={sizeOf.get(p.key)} measuring={sizes.isLoading} t={t} />
              ))}
            </ul>
          </article>
        )}

        {data && (
          <div className="set-tools">
            <div className="search">
              <Icon name="search" />
              <input
                className="input"
                type="search"
                placeholder={t("find")}
                aria-label={t("find")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="seg" role="group" aria-label={t("which")}>
              <button type="button" aria-pressed={show === "all"} onClick={() => setShow("all")}>
                {t("all")}
              </button>
              <button type="button" aria-pressed={show === "changed"} onClick={() => setShow("changed")}>
                {t("changedCount", { count: changedCount })}
              </button>
            </div>
          </div>
        )}

        {data && !sections.length && <p className="help">{t("noMatch")}</p>}
        {sections.map((s) => (
          <SectionCard key={s.id} section={s} t={t} />
        ))}
      </div>
    </Screen>
  );
}

function filterSections(sections: SettingSection[], query: string, show: Show): SettingSection[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return sections
    .map((s) => ({
      ...s,
      vars: s.vars.filter((v) => {
        if (show === "changed" && !v.changed) return false;
        const text = `${v.key} ${v.value ?? ""} ${v.description} ${s.title}`.toLowerCase();
        return words.every((w) => text.includes(w));
      }),
    }))
    .filter((s) => s.vars.length);
}

function PathRow({ path: p, size, measuring, t }: { path: SettingPath; size?: SettingPathSize; measuring: boolean; t: ST }) {
  const used = p.totalBytes != null && p.freeBytes != null ? p.totalBytes - p.freeBytes : null;
  const ratio = used != null && p.totalBytes ? used / p.totalBytes : 0;
  const tone = ratio >= 0.95 ? "crit" : ratio >= 0.9 ? "cau" : undefined;
  let sizeText = "--";
  if (size?.bytes != null) sizeText = `${size.complete ? "" : "≥ "}${fmtBytes(size.bytes)}`;
  else if (measuring && p.exists) sizeText = t("measuring");

  return (
    <li className="set-path">
      <div className="set-path-head">
        <span className="data set-key">{p.key}</span>
        {!p.installed && <SmBadge tone="off">{t("notInstalled")}</SmBadge>}
        {p.installed && !p.exists && <SmBadge tone="crit">{t("missing")}</SmBadge>}
        <span className="data set-size" aria-label={t("size", { size: sizeText })}>
          {sizeText}
        </span>
      </div>
      <span className="data set-value">{p.hostPath ?? p.value}</span>
      {p.description && <span className="help">{p.description}</span>}
      {p.totalBytes != null && (
        <>
          <Bar ratio={ratio} cells={32} tone={tone} label={t("used", { drive: p.mountPoint ?? t("drive") })} />
          <span className="label">
            {t("freeOf", { free: fmtBytes(p.freeBytes), total: fmtBytes(p.totalBytes) })}
            {p.device && ` · ${p.device}`}
            {p.fsType && ` · ${p.fsType}`}
            {p.mountPoint && ` · ${t("on", { mount: p.mountPoint })}`}
            {size && size.files > 0 && ` · ${t("files", { count: size.files })}`}
          </span>
        </>
      )}
      {p.installed && !p.exists && (
        <span className="help">{t("noFolder")}</span>
      )}
    </li>
  );
}

function SectionCard({ section: s, t }: { section: SettingSection; t: ST }) {
  return (
    <article className={`card set-section${s.installed ? "" : " is-off"}`}>
      <div className="card-head">
        <h2 className="h2">{s.title}</h2>
        {!s.installed && <SmBadge tone="off">{t("notInstalled")}</SmBadge>}
      </div>
      <dl className="set-vars">
        {s.vars.map((v) => (
          <VarRow key={v.key} v={v} t={t} />
        ))}
      </dl>
    </article>
  );
}

function VarRow({ v, t }: { v: SettingVar; t: ST }) {
  let value: string;
  if (v.secret) value = v.isSet ? t("hidden") : t("notSet");
  else value = v.value ?? t("empty");
  return (
    <div className="set-var">
      <dt className="data set-key">
        {v.key}
        {v.changed && <SmBadge tone="info">{t("changed")}</SmBadge>}
      </dt>
      <dd>
        <span className={`data set-value${v.value == null ? " is-empty" : ""}`}>{value}</span>
        {v.changed && !v.secret && v.defaultValue != null && (
          <span className="label set-default">{t("default", { value: v.defaultValue === "" ? t("empty") : v.defaultValue })}</span>
        )}
        {v.description && <span className="help">{v.description}</span>}
      </dd>
    </div>
  );
}
