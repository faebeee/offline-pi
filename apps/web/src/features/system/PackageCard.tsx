import { getPackageStatusQueryKey, packageRemove, usePackageStart, usePackageStatus, type InstallPackageStatus } from "@outpost/api-client";
import { ago, bytes } from "@outpost/ui/outpost.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Banner, Icon, Progress } from "../../ui/outpost";
import { Kv } from "./parts";
import "./update.css";

const RUNTIME: Record<InstallPackageStatus["runtime"], string> = {
  containers: "With the core image: the new device needs Podman installed.",
  processes: "With Node.js, the tools and the built app: the new device needs nothing else.",
  source: "Project files only: the new device needs internet to install.",
};

const ARCH: Record<string, string> = {
  arm64: "64-bit ARM (Raspberry Pi 4 and 5, 64-bit OS)",
  x64: "64-bit x86 (PCs)",
};

/**
 * "Install on another device": a zip of this Outpost without its data, with
 * everything the installer would download, to set up a device without
 * internet. Admins only (the System screen is).
 */
export function PackageCard() {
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
        <h2 className="h2">Install on another device</h2>
      </div>
      <p className="body-sm fg2">
        A zip of this Outpost without its data (no accounts, notes, maps, books or files)
        {p?.runtime === "source"
          ? ". Unpack it on the new device and run ./install.sh."
          : ", with what installing would otherwise download. Unpack it on the new device and run ./install.sh: no internet needed."}
      </p>
      {p && (
        <Kv
          rows={[
            ["Contents", RUNTIME[p.runtime]],
            ["For", ARCH[p.arch] ?? p.arch],
            ["Version", p.state === "ready" ? p.version : null],
            ["Made", p.state === "ready" && p.createdAt ? ago(p.createdAt / 1000) : null],
            ["Size", p.size != null ? `${building ? "about " : ""}${bytes(p.size)}` : null],
            [
              "Map fonts",
              p.mapAssets == null
                ? null
                : p.mapAssets
                  ? "Inside"
                  : "Not downloaded here yet: maps on the new device show no labels until it is online once",
            ],
          ]}
        />
      )}
      {building && (
        <div className="vstack">
          <Progress ratio={p?.progress ?? 0} />
          <span className="label">Making the package · {Math.round((p?.progress ?? 0) * 100)} %</span>
        </div>
      )}
      {p?.state === "failed" && (
        <Banner tone="crit" title="No package">
          {p.error}
        </Banner>
      )}
      {(start.error || remove.error || status.error) && (
        <Banner tone="crit" title="Did not work">
          {(start.error ?? remove.error ?? status.error)?.message}
        </Banner>
      )}
      <div className="update-actions">
        {p?.state === "ready" && p.fileName && (
          <a className="btn btn-primary" href="/api/system/package/download" download={p.fileName}>
            <Icon name="download" />
            Download
          </a>
        )}
        {!building && (
          <button type="button" className="btn" disabled={start.isPending || !p} onClick={() => start.mutate()}>
            <Icon name={p?.state === "ready" ? "refresh" : "plus"} />
            {p?.state === "ready" ? "Make it again" : "Make the package"}
          </button>
        )}
        {(building || p?.state === "ready") && (
          <button
            type="button"
            className="btn"
            disabled={remove.isPending}
            onClick={() => (building || window.confirm("Delete the install package? You can make it again any time.")) && remove.mutate()}
          >
            <Icon name={building ? "close" : "trash"} />
            {building ? "Cancel" : "Delete"}
          </button>
        )}
      </div>
      <p className="body-sm fg2 help">
        It is made on this device's disk (next to the data) and takes a few minutes. The new device needs the same
        processor type. Map regions and books aren't inside: share them with Sync.
      </p>
    </article>
  );
}
