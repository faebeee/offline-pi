import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { ModulesService } from '../../../platform/modules/modules.service';

/** Maps answers only while it is installed (MODULES); otherwise 404, as for a module that isn't there. */
@Injectable()
export class MapsInstalledGuard implements CanActivate {
  constructor(private readonly modules: ModulesService) {}

  canActivate(): boolean {
    assertMapsInstalled(this.modules);
    return true;
  }
}

export function assertMapsInstalled(modules: Pick<ModulesService, 'isInstalled'>): void {
  if (!modules.isInstalled('maps')) {
    throw new NotFoundException({ statusCode: 404, message: 'Maps is not installed: run ./install.sh.', module: 'maps' });
  }
}
