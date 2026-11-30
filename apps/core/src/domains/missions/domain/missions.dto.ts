// The missions domain's contract: plans for an undertaking (a trip, a
// supply run, a search): objective, briefing (rich text like a note),
// waypoints on the map, timetable, team, checklist, comms and risks. Kept
// by core itself (infrastructure/missions.store.ts); a mission marked
// `sync` is shared with paired outposts by domain sync.
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';

export const MISSION_STATUSES = ['planning', 'ready', 'active', 'done', 'cancelled'] as const;
export const WAYPOINT_KINDS = ['meeting', 'objective', 'camp', 'water', 'danger', 'other'] as const;
export const CHECK_GROUPS = ['gear', 'task', 'other'] as const;
export const RISK_LEVELS = ['low', 'medium', 'high'] as const;

/** "2026-12-01T08:00": local time as entered (no time zone) */
export const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class MissionOrigin {
  id!: string;
  name!: string;
}

export class Waypoint {
  id!: string;
  name!: string;
  kind!: 'meeting' | 'objective' | 'camp' | 'water' | 'danger' | 'other';
  lat!: number;
  lon!: number;
  note!: string;
}

export class TimetableEntry {
  id!: string;
  /** local time, "2026-12-01T08:00" */
  at!: string;
  title!: string;
  /** a waypoint of this mission, or null */
  waypointId!: string | null;
  /** a team member of this mission, or null */
  assigneeId!: string | null;
  done!: boolean;
  note!: string;
}

export class TeamMember {
  id!: string;
  name!: string;
  role!: string;
  /** radio callsign */
  callsign!: string;
  /** phone, radio or where to find them */
  contact!: string;
}

export class ChecklistItem {
  id!: string;
  text!: string;
  group!: 'gear' | 'task' | 'other';
  /** free text, e.g. "2" or "10 L" */
  quantity!: string;
  done!: boolean;
}

export class CommsChannel {
  id!: string;
  /** e.g. "Base", "PMR 3", "Satellite phone" */
  label!: string;
  /** frequency, channel or number */
  value!: string;
  note!: string;
}

export class Risk {
  id!: string;
  title!: string;
  level!: 'low' | 'medium' | 'high';
  mitigation!: string;
}

export class MissionSummary {
  id!: string;
  title!: string;
  status!: 'planning' | 'ready' | 'active' | 'done' | 'cancelled';
  objective!: string;
  /** local time or null */
  start!: string | null;
  end!: string | null;
  /** shared with paired outposts (domain sync) */
  sync!: boolean;
  /** unix seconds */
  updatedAt!: number;
  origin!: MissionOrigin | null;
  waypoints!: number;
  /** timetable entries */
  steps!: number;
  /** checklist items done / all */
  checked!: number;
  checks!: number;
}

export class Mission extends MissionSummary {
  /** where, in words (or a map region name) */
  area!: string;
  /** rich text: a Tiptap (ProseMirror) JSON document, like a note's body */
  @ApiProperty({ type: 'object', additionalProperties: true })
  briefing!: Record<string, unknown>;
  /** notes (domain notes) this mission refers to */
  noteIds!: string[];
  /** draw the waypoints, in order, as a route */
  route!: boolean;
  waypointList!: Waypoint[];
  timetable!: TimetableEntry[];
  team!: TeamMember[];
  checklist!: ChecklistItem[];
  comms!: CommsChannel[];
  risks!: Risk[];
  /** unix seconds */
  createdAt!: number;
  createdBy!: string | null;
  /** the person asking may delete it (admins, and whoever created it) */
  canDelete!: boolean;
  /** the person asking may switch sharing with other outposts (admins, and whoever created it) */
  canShare!: boolean;
}

/** A waypoint of an open mission, for the Maps screen's mission layer. */
export class MissionWaypoint {
  missionId!: string;
  missionTitle!: string;
  status!: 'planning' | 'ready' | 'active' | 'done' | 'cancelled';
  /** its place in the mission's list (0-based); the stop number when route is on */
  index!: number;
  /** the mission draws its waypoints as a route */
  route!: boolean;
  id!: string;
  name!: string;
  kind!: 'meeting' | 'objective' | 'camp' | 'water' | 'danger' | 'other';
  lat!: number;
  lon!: number;
  note!: string;
}

/** Socket.IO /missions "changed". */
export class MissionsChanged {
  changed!: string[];
  deleted!: string[];
}

export class CreateMissionRequest {
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  title!: string;

  @IsOptional()
  @IsBoolean()
  sync?: boolean;
}

/**
 * Only the fields given change; a list given replaces the whole list. Every
 * field is checked by the store (missions.model.ts): unknown keys dropped,
 * lengths capped.
 */
export class UpdateMissionRequest {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @IsIn(MISSION_STATUSES)
  status?: 'planning' | 'ready' | 'active' | 'done' | 'cancelled';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  objective?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Matches(LOCAL_TIME)
  start?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Matches(LOCAL_TIME)
  end?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  area?: string;

  @IsOptional()
  @IsObject()
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  briefing?: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  noteIds?: string[];

  @IsOptional()
  @IsBoolean()
  route?: boolean;

  @IsOptional()
  @IsArray()
  waypointList?: Waypoint[];

  @IsOptional()
  @IsArray()
  timetable?: TimetableEntry[];

  @IsOptional()
  @IsArray()
  team?: TeamMember[];

  @IsOptional()
  @IsArray()
  checklist?: ChecklistItem[];

  @IsOptional()
  @IsArray()
  comms?: CommsChannel[];

  @IsOptional()
  @IsArray()
  risks?: Risk[];

  @IsOptional()
  @IsBoolean()
  sync?: boolean;
}
