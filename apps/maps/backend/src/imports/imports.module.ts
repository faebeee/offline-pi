import { Module } from "@nestjs/common";
import { JobsModule } from "../jobs/jobs.module.ts";
import { RegionsModule } from "../regions/regions.module.ts";
import { ToolsModule } from "../tools/tools.module.ts";
import { ImportService } from "./import.service.ts";
import { ImportsController } from "./imports.controller.ts";

@Module({
  imports: [JobsModule, RegionsModule, ToolsModule],
  controllers: [ImportsController],
  providers: [ImportService],
})
export class ImportsModule {}
