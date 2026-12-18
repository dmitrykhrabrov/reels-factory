import { Global, Module } from '@nestjs/common';
import { MetricsExpositionController } from './metrics-exposition.controller';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';
import { PrometheusService } from './prometheus.service';

@Global()
@Module({
  controllers: [MetricsController, MetricsExpositionController],
  providers: [MetricsService, PrometheusService],
  exports: [MetricsService, PrometheusService],
})
export class MetricsModule {}
