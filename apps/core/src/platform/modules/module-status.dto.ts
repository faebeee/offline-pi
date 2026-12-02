/** One module as the home page and the nav see it (`GET /api/modules`). */
export class ModuleStatus {
  id!: string;
  num!: number;
  label!: string;
  icon!: string;
  description!: string;
  /** web route of the module (e.g. /maps/); also its passthrough under /svc */
  path!: string;
  optional!: boolean;
  /** nav group: apps on top, system screens (System, Logs, ...) at the bottom */
  nav!: 'apps' | 'system';
  /** only shown to admins (e.g. Users) */
  adminOnly!: boolean;
  /** podman container name, outpost-<service> (outpost-core for a module core serves) */
  container!: string;
  /** served by core itself (Maps, Library, Network): no container of its own */
  inCore!: boolean;
  /** can be switched on and off on the dashboard (a container, or a process core runs for it) */
  controllable!: boolean;
  installed!: boolean;
  /** switched on (persisted); modules not installed are never enabled */
  enabled!: boolean;
  /** a start/stop is in flight */
  busy!: 'start' | 'stop' | null;
  /** requires[] entries that are still unset */
  missing!: string[];
  /** 'missing' = no container, otherwise the container's state (running, exited, created, ...) */
  state!: string;
  health!: string | null;
  /** last start/stop failure, cleared on the next attempt */
  error!: string | null;
}

export class ModulesOverview {
  /** core can reach podman.socket and start/stop modules */
  control!: boolean;
  controlError!: string | null;
  modules!: ModuleStatus[];
}

export class ModuleActionResult {
  module!: ModuleStatus;
}
