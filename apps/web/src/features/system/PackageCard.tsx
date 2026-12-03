import { getPackageStatusQueryKey, packageRemove, usePackageStart, usePackageStatus, type InstallPackageStatus } from "@outpost/api-client";
import { ago, bytes } from "../../app/format";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Banner, Icon, Progress } from "../../ui/outpost";
import { Kv } from "./parts";
import "./update.css";
import { useT } from "../../app/i18n";
import { systemMessages } from "./messages";

const RUNTIME = {
  containers: "runtimeContainers",
  processes: "runtimeProcesses",
  source: "runtimeSource",
} as const satisfies Record<InstallPackageStatus["runtime"], string>;

const ARCH = { arm64: "archArm64", x64: "archX64" } as const;

/**
 * "Install on another device": a zip of this Outpost without its data, with
 * everything the installer would download, to set up a device without
 * internet. Admins only (the System screen is).
 */
export function PackageCard() {
  const t = useT(systemMessages);
  const qc = useQueryClient();
  const status = usePackageStatus({
    query: { refetchInterval: (q) => (q.state.data?.state === "building" ? 1000 : false) },
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: getPackageStatusQueryKey() });
  const start = usePackageStart({ mutation: { onSuccess: (s) => qc.setQueryData(getPackageStatusQueryKey(), s) } });
  const remove = useMutation({ mutationFn: () => packageRemove(), onSettled: refresh });
  const p = status.data;
  const building = p?.state === "building";

  return (
    <article className="card">
      <div className="card-head">
        <h2 className="h2">{t("installOther")}</h2>
      </div>
      <p className="body-sm fg2">
        {t("zipIntro")}
        {p?.runtime === "source" ? t("zipSource") : t("zipFull")}
      </p>
      {p && (
        <Kv
          rows={[
            [t("contents"), t(RUNTIME[p.runtime])],
            [t("for"), p.arch in ARCH ? t(ARCH[p.arch as keyof typeof ARCH]) : p.arch],
            [t("version"), p.state === "ready" ? p.version : null],
            [t("made"), p.state === "ready" && p.createdAt ? ago(p.createdAt / 1000) : null],
            [t("size"), p.size != null ? (building ? t("about", { size: bytes(p.size) }) : bytes(p.size)) : null],
            [t("mapFonts"), p.mapAssets == null ? null : p.mapAssets ? t("inside") : t("fontsMissing")],
          ]}
        />
      )}
      {building && (
        <div className="vstack">
          <Progress ratio={p?.progress ?? 0} />
          <span className="label">{t("making", { pct: Math.round((p?.progress ?? 0) * 100) })}</span>
        </div>
      )}
      {p?.state === "failed" && (
        <Banner tone="crit" title={t("noPackage")}>
          {p.error}
        </Banner>
      )}
      {(start.error || remove.error || status.error) && (
        <Banner tone="crit" title={t("didNotWork")}>
          {(start.error ?? remove.error ?? status.error)?.message}
        </Banner>
      )}
      <div className="update-actions">
        {p?.state === "ready" && p.fileName && (
          <a className="btn btn-primary" href="/api/system/package/download" download={p.fileName}>
            <Icon name="download" />
            {t("downloadBtn")}
          </a>
        )}
        {!building && (
          <button type="button" className="btn" disabled={start.isPending || !p} onClick={() => start.mutate()}>
            <Icon name={p?.state === "ready" ? "refresh" : "plus"} />
            {p?.state === "ready" ? t("makeAgain") : t("make")}
          </button>
        )}
        {(building || p?.state === "ready") && (
          <button
            type="button"
            className="btn"
            disabled={remove.isPending}
            onClick={() => (building || window.confirm(t("confirmDelete"))) && remove.mutate()}
          >
            <Icon name={building ? "close" : "trash"} />
            {building ? t("cancel") : t("delete")}
          </button>
        )}
      </div>
      <p className="body-sm fg2 help">{t("packageHelp")}</p>
    </article>
  );
}
