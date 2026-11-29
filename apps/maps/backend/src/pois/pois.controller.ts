import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import type {
  ApplyPoisRequest,
  ApplyPoisResult,
  Bbox,
  CreatePoiRequest,
  Poi,
  PoiChanges,
  PoisResponse,
  StampPoisRequest,
  UpdatePoiRequest,
} from "@outpost/maps-shared";
import { parseBbox, PoisService } from "./pois.service.ts";

@Controller("api/pois")
export class PoisController {
  constructor(private readonly pois: PoisService) {}

  /** All points of interest, optionally limited to a `minLon,minLat,maxLon,maxLat` box. */
  @Get()
  async list(@Query("bbox") bbox?: string): Promise<PoisResponse> {
    const box = bbox?.trim() ? parseBbox(bbox) : undefined;
    return { pois: await this.pois.list(box) };
  }

  /** Sync: POIs and tombstones changed after `since`, optionally inside `boxes` ("a,b,c,d;e,f,g,h"). */
  @Get("changes")
  changes(@Query("since") since?: string, @Query("boxes") boxes?: string): Promise<PoiChanges> {
    const list: Bbox[] | null = boxes?.trim() ? boxes.split(";").filter(Boolean).map(parseBbox) : null;
    return this.pois.changes(Math.max(0, Number(since) || 0), list);
  }

  /** Sync: merge POIs and tombstones from another instance. */
  @Post("apply")
  @HttpCode(200)
  apply(@Body() body: ApplyPoisRequest): Promise<ApplyPoisResult> {
    return this.pois.apply(body?.pois, body?.tombstones);
  }

  /** Sync: give POIs from before sync their origin and clock. */
  @Post("stamp")
  @HttpCode(200)
  async stamp(@Body() body: StampPoisRequest): Promise<{ stamped: number }> {
    return { stamped: await this.pois.stamp(body?.origin, body?.originName) };
  }

  @Post()
  @HttpCode(201)
  create(@Body() body: CreatePoiRequest): Promise<Poi> {
    return this.pois.create(body ?? ({} as CreatePoiRequest));
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() body: UpdatePoiRequest): Promise<Poi> {
    return this.pois.update(id, body ?? {});
  }

  @Delete(":id")
  @HttpCode(204)
  remove(@Param("id") id: string, @Query("hlc") hlc?: string): Promise<void> {
    return this.pois.remove(id, hlc);
  }
}
