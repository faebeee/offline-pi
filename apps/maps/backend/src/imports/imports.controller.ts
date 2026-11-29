import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import type { ImportRegionRequest, Job } from "@outpost/maps-shared";
import { ImportService } from "./import.service.ts";

@Controller("api/imports")
export class ImportsController {
  constructor(private readonly imports: ImportService) {}

  /** Starts an import job: fetches a region archive from a URL and adds it. */
  @Post()
  @HttpCode(202)
  create(@Body() body: ImportRegionRequest): Promise<Job> {
    return this.imports.start(body ?? ({} as ImportRegionRequest));
  }
}
