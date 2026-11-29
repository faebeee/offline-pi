import { MigrationInterface, QueryRunner, Table, TableColumn, TableIndex } from "typeorm";

/**
 * Sync for POIs (core's domain sync): the sync columns on `pois`, numbered
 * in creation order, and the `poi_tombstones` table. Existing POIs get
 * their origin and clock from core on its first sync (`POST /api/pois/stamp`).
 */
export class PoiSync1764400000000 implements MigrationInterface {
  name = "PoiSync1764400000000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isPostgres = queryRunner.connection.options.type === "postgres";
    const uuid = isPostgres ? "uuid" : "varchar";

    await queryRunner.addColumns("pois", [
      new TableColumn({ name: "origin", type: "varchar", length: "64", isNullable: true }),
      new TableColumn({ name: "origin_name", type: "varchar", length: "40", isNullable: true }),
      new TableColumn({ name: "hlc", type: "varchar", length: "96", isNullable: true }),
      new TableColumn({ name: "seq", type: "integer", isNullable: false, default: 0 }),
    ]);
    // number the existing POIs in creation order
    await queryRunner.query(
      `UPDATE pois SET seq = (SELECT COUNT(*) FROM pois p2 WHERE p2.created_at < pois.created_at OR (p2.created_at = pois.created_at AND p2.id <= pois.id))`,
    );
    await queryRunner.createIndex("pois", new TableIndex({ name: "pois_seq", columnNames: ["seq"] }));

    await queryRunner.createTable(
      new Table({
        name: "poi_tombstones",
        columns: [
          { name: "id", type: uuid, isPrimary: true },
          { name: "origin", type: "varchar", length: "64", isNullable: true },
          { name: "hlc", type: "varchar", length: "96", isNullable: false },
          { name: "seq", type: "integer", isNullable: false },
          { name: "deleted_at", type: "varchar", length: "32", isNullable: false },
        ],
      }),
    );
    await queryRunner.createIndex("poi_tombstones", new TableIndex({ name: "poi_tombstones_seq", columnNames: ["seq"] }));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropIndex("poi_tombstones", "poi_tombstones_seq");
    await queryRunner.dropTable("poi_tombstones");
    await queryRunner.dropIndex("pois", "pois_seq");
    for (const c of ["seq", "hlc", "origin_name", "origin"]) await queryRunner.dropColumn("pois", c);
  }
}
