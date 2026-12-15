import { Global, Module } from '@nestjs/common';
import { OutboxService } from './outbox.service';
import { QueueRuntimeService } from './queue-runtime.service';
import { QueueService } from './queue.service';

@Global()
@Module({
  providers: [QueueService, OutboxService, QueueRuntimeService],
  exports: [QueueService, OutboxService],
})
export class QueueModule {}
