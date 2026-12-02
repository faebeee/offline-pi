// The users domain's contract: accounts, logins and roles. The accounts
// themselves live in the shared kernel (platform/auth), since every request
// is checked against them.
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);
const NAME = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const NAME_MSG = 'A user name is 1 to 32 letters, digits, dots, dashes or underscores.';

export class Account {
  id!: string;
  username!: string;
  /** admin: also the control actions (modules, devices, deleting shared data) and the accounts */
  role!: 'admin' | 'user';
  /** unix seconds; null for the scripts' local access */
  createdAt!: number | null;
}

export class AuthState {
  /** no account exists yet: the web app asks for the admin account (and the setup code) */
  setup!: boolean;
  /** the logged-in account, null when logged out */
  user!: Account | null;
}

export class LoginRequest {
  @Transform(lower)
  @IsString()
  @MaxLength(32)
  username!: string;

  @IsString()
  @MaxLength(200)
  password!: string;
}

/** The first admin account (first run only). */
export class SetupRequest {
  /** the one-time setup code: CORE_DATA_DIR/setup.code, printed by install.sh / start.sh */
  @IsString()
  @MaxLength(20)
  code!: string;

  @Transform(lower)
  @IsString()
  @Matches(NAME, { message: NAME_MSG })
  username!: string;

  /** at least 8 characters */
  @IsString()
  @MinLength(8, { message: 'A password needs at least 8 characters.' })
  @MaxLength(200)
  password!: string;
}

export class ChangePasswordRequest {
  @IsString()
  @MaxLength(200)
  current!: string;

  @IsString()
  @MinLength(8, { message: 'A password needs at least 8 characters.' })
  @MaxLength(200)
  password!: string;
}

export class CreateUserRequest {
  @Transform(lower)
  @IsString()
  @Matches(NAME, { message: NAME_MSG })
  username!: string;

  @IsString()
  @MinLength(8, { message: 'A password needs at least 8 characters.' })
  @MaxLength(200)
  password!: string;

  @IsIn(['admin', 'user'])
  role!: 'admin' | 'user';
}

/** Only the fields given change; a new password logs the account out everywhere. */
export class UpdateUserRequest {
  @IsOptional()
  @IsIn(['admin', 'user'])
  role?: 'admin' | 'user';

  @IsOptional()
  @IsString()
  @MinLength(8, { message: 'A password needs at least 8 characters.' })
  @MaxLength(200)
  password?: string;
}

/** One login of an account: a browser or device that is logged in. */
export class LoginSession {
  /** a handle for this login (not its token) */
  ref!: string;
  /** browser and system, e.g. "Chrome on Android" */
  device!: string;
  /** the address it was last used from */
  ip!: string | null;
  /** when it logged in (unix seconds); null for logins from before this list */
  createdAt!: number | null;
  /** when it was last used (unix seconds, to the minute) */
  lastSeen!: number | null;
  /** the login of the browser asking */
  current!: boolean;
}

/** Who did what (logins, accounts, deleting shared data, devices, modules, sync). */
export class ActivityEntryView {
  /** grows with every entry; the cursor for older ones */
  seq!: number;
  /** ms */
  at!: number;
  /** the account, as it was named then; null: nobody logged in (a failed login) */
  actor!: ActivityActorView | null;
  /** "<area>.<what>": auth.login, auth.login-failed, auth.logout, auth.password, users.create, users.role, users.password, users.delete, users.end-login, users.end-logins, files.upload, files.replace, files.folder, files.move, files.delete, board.delete, board.pin, board.unpin, notes.delete, missions.delete, supplies.delete, maps.delete-region, maps.delete-place, network.block, network.unblock, network.forget, network.name, modules.start, modules.stop, sync.rename, sync.pair, sync.unpair, sync.import, connect.wifi, connect.wifi-hotspot, library.selection, assistant.instructions, system.package */
  action!: string;
  /** what it was done to: a file's path, a note's title, an account's name, a MAC address */
  target!: string;
  ip!: string | null;
  /** how often in a row */
  count!: number;
}

export class ActivityActorView {
  id!: string;
  name!: string;
}

export class ActivityPage {
  /** newest first */
  entries!: ActivityEntryView[];
  /** older entries exist: ask again with before = the last seq */
  more!: boolean;
}

export class ActivityQuery {
  /** only entries older than this seq */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  before?: number;

  /** how many (default 100, max 500) */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;

  /** only this account's */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  actor?: string;

  /** only this area (the action's first part: auth, users, files, ...) */
  @IsOptional()
  @IsString()
  @Matches(/^[a-z]{1,20}$/)
  area?: string;
}
