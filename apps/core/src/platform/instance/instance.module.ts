import { Global, Module } from '@nestjs/common';
import { InstanceService } from './instance.service';

/** This instance's id, name and clock (sync). Global: every syncable store stamps its changes. */
@Global()
@Module({ providers: [InstanceService], exports: [InstanceService] })
export class InstanceModule {}
