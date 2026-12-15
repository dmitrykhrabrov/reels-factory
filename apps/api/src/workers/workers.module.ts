import { Module } from '@nestjs/common';
import { JobsModule } from '../jobs/jobs.module';
import { QueueModule } from '../queue/queue.module';
import { WorkerService } from './worker.service';

@Module({
  imports: [JobsModule, QueueModule],
  providers: [WorkerService],
  exports: [WorkerService],
})
export class WorkersModule {}
