// The install package's contract: a zip of this Outpost without its data,
// to install it on another device without internet (System screen).

export class InstallPackageStatus {
  /** none: no package; building: being written; ready: can be downloaded; failed: see error */
  state!: 'none' | 'building' | 'ready' | 'failed';
  /** 0 to 1 while building */
  progress!: number | null;
  /** the file's name, e.g. outpost-0.6.0-containers-arm64.zip */
  fileName!: string | null;
  /** bytes (ready), or the size estimated before building */
  size!: number | null;
  /** ms, when it was finished */
  createdAt!: number | null;
  /** the Outpost version inside */
  version!: string | null;
  /**
   * how the new device will run it, like this one: containers (the core image
   * inside; needs Podman there), processes (Node, the tools and the built app
   * inside), source (project files only: the new device needs internet)
   */
  runtime!: 'containers' | 'processes' | 'source';
  /** processor type the package is for: arm64 (Raspberry Pi 4/5) or x64 */
  arch!: string;
  /**
   * the map fonts and sprites are (or would be) inside: false when Maps
   * hasn't downloaded them here yet (maps show no labels on the new device
   * until it is online once); null without Maps
   */
  mapAssets!: boolean | null;
  /** why the last build failed */
  error!: string | null;
}
