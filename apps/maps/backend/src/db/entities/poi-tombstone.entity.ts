import { Column, Entity, Index, PrimaryColumn } from "typeorm";

/** A deleted POI (sync): kept so another instance's sync doesn't bring it back. */
@Entity({ name: "poi_tombstones" })
export class PoiTombstoneEntity {
  @PrimaryColumn({ type: "uuid" })
  id!: string;

  @Column({ type: "varchar", length: 64, nullable: true })
  origin!: string | null;

  @Column({ type: "varchar", length: 96 })
  hlc!: string;

  @Index("poi_tombstones_seq")
  @Column({ type: "integer" })
  seq!: number;

  @Column({ name: "deleted_at", type: "varchar", length: 32 })
  deletedAt!: string;
}
