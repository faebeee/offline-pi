import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { layers, namedFlavor, type Flavor } from '@protomaps/basemaps';
import { isTheme, type RegionRecord, type Theme } from '../domain/maps.model';
import { RegistryService } from '../infrastructure/registry.service';

/**
 * The viewer's dark and light themes follow the Outpost UI tokens (DESIGN.md
 * section 7, "Map"): the ground is `--map`, no-data areas are `--bg`, water
 * a muted `--info`. Only the surfaces are tuned; roads, labels and POI
 * colours stay as the flavor ships them. The other flavors are untouched.
 */
const OUTPOST: Partial<Record<Theme, Partial<Flavor>>> = {
  dark: { background: '#0A0E0D', earth: '#0E1412', water: '#14292C', boundaries: '#405049' },
  light: { background: '#E8ECE9', earth: '#F1F3EC', water: '#BFD9DA', boundaries: '#97A69F' },
};

const flavorFor = (theme: Theme): Flavor => ({ ...namedFlavor(theme), ...OUTPOST[theme] });

const ATTRIBUTION = '<a href="https://protomaps.com">Protomaps</a> © <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>';

/** A Host header core will put into URLs: a name or address, an optional port. */
const HOST = /^(\[[0-9a-fA-F:.]+\]|[a-zA-Z0-9.-]+)(:\d{1,5})?$/;

/**
 * Where a style's tiles, fonts and sprites are fetched from, as the browser
 * reached core: its scheme (https when it came over TLS, so a secure page
 * gets no mixed content) and its Host header, plus the Maps files path.
 */
export function publicBase(secure: boolean, host: string | undefined): string {
  if (!host || !HOST.test(host)) throw new BadRequestException('bad Host header');
  return `${secure ? 'https' : 'http'}://${host}/svc/maps`;
}

const sourceId = (region: RegionRecord) => `pm-${region.name}`;

/** MapLibre styles for the downloaded regions, built in core; every URL points back at core. */
@Injectable()
export class StyleService {
  constructor(private readonly registry: RegistryService) {}

  /**
   * The style NAME ("_all": every region) in THEME, for a browser that
   * reached core over SECURE (TLS or not) at HOST.
   */
  async style(name: string, theme: string, secure: boolean, host: string | undefined): Promise<Record<string, unknown>> {
    if (!isTheme(theme)) throw new BadRequestException(`unknown theme "${theme}"`);
    const origin = publicBase(secure, host);
    // readAvailable: a region whose archive vanished would be a source that 404s on every tile
    if (name === '_all') return this.buildAll(await this.registry.readAvailable(), theme, origin);
    const region = await this.registry.get(name);
    if (!region) throw new NotFoundException(`unknown region "${name}"`);
    return this.build(region, theme, origin);
  }

  /** A style for one region. */
  build(region: RegionRecord, theme: Theme, origin: string) {
    const flavor = flavorFor(theme);
    return {
      version: 8 as const,
      name: `${region.label} (${theme})`,
      glyphs: `${origin}/fonts/{fontstack}/{range}.pbf`,
      sprite: `${origin}/sprites/${theme}`,
      sources: {
        protomaps: {
          type: 'vector' as const,
          tiles: [`${origin}/tiles/${region.name}/{z}/{x}/{y}.mvt`],
          minzoom: region.minzoom,
          maxzoom: region.maxzoom,
          bounds: region.bbox,
          attribution: ATTRIBUTION,
        },
      },
      layers: [
        { id: 'background', type: 'background' as const, paint: { 'background-color': flavor.background } },
        ...layers('protomaps', flavor, { lang: 'en' }).filter((l) => l.id !== 'background'),
      ],
    };
  }

  /**
   * One style that renders every region at once: a vector source per region,
   * each with the full layer stack. The stacks are interleaved by index, not
   * concatenated, so a later region's land and water never paint over an
   * earlier region's roads and labels where they overlap. Each source has its
   * own `bounds`, so MapLibre only asks for tiles inside its region.
   */
  buildAll(regions: RegionRecord[], theme: Theme, origin: string) {
    const flavor = flavorFor(theme);
    const sources: Record<string, unknown> = {};
    for (const region of regions) {
      sources[sourceId(region)] = {
        type: 'vector' as const,
        tiles: [`${origin}/tiles/${region.name}/{z}/{x}/{y}.mvt`],
        minzoom: region.minzoom,
        maxzoom: region.maxzoom,
        bounds: region.bbox,
        attribution: ATTRIBUTION,
      };
    }
    const stacks = regions.map((region) => layers(sourceId(region), flavor, { lang: 'en' }).filter((l) => l.id !== 'background'));
    const depth = stacks.reduce((max, stack) => Math.max(max, stack.length), 0);
    const interleaved = [];
    for (let i = 0; i < depth; i += 1) {
      for (const [index, stack] of stacks.entries()) {
        const layer = stack[i];
        if (layer) interleaved.push({ ...layer, id: `${regions[index].name}:${layer.id}` });
      }
    }
    return {
      version: 8 as const,
      name: `All regions (${theme})`,
      glyphs: `${origin}/fonts/{fontstack}/{range}.pbf`,
      sprite: `${origin}/sprites/${theme}`,
      sources,
      layers: [{ id: 'background', type: 'background' as const, paint: { 'background-color': flavor.background } }, ...interleaved],
    };
  }
}
