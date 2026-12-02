import { ConnectedSocket, MessageBody, OnGatewayInit, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { registerEventModels } from '../../platform/openapi/openapi';
import { socketOptions } from '../../platform/realtime/socket-options';
import { JobsService } from './application/jobs.service';
import { Job } from './domain/maps.dto';

registerEventModels(Job);

const room = (id: string) => `job:${id}`;

/**
 * Socket.IO namespace /maps. The browser sends `watchJob` / `unwatchJob`
 * with a job id; core sends `job` (Job) on every change (JobsService).
 */
@WebSocketGateway(socketOptions('/maps'))
export class MapsEvents implements OnGatewayInit {
  @WebSocketServer()
  nsp!: Namespace;

  constructor(private readonly jobs: JobsService) {}

  afterInit() {
    this.jobs.updates$.subscribe((job) => this.nsp.to(room(job.id)).emit('job', job));
  }

  @SubscribeMessage('watchJob')
  async watchJob(@ConnectedSocket() client: Socket, @MessageBody() id: string) {
    if (typeof id !== 'string' || !id || id.length > 64) return;
    await client.join(room(id));
    // only changes follow: start this browser off with the current state
    try {
      client.emit('job', this.jobs.get(id));
    } catch {
      // unknown job: nothing to send
    }
  }

  @SubscribeMessage('unwatchJob')
  async unwatchJob(@ConnectedSocket() client: Socket, @MessageBody() id: string) {
    if (typeof id !== 'string') return;
    await client.leave(room(id));
  }
}
