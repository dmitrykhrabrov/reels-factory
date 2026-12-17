import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class HealthLiveDto {
  @ApiProperty({ enum: ['ok'] })
  status!: 'ok';

  @ApiProperty()
  version!: string;

  @ApiProperty({ description: 'Полный APP_COMMIT_SHA (как передан в env)' })
  commit!: string;
}

export class HealthChecksDto {
  @ApiProperty({ enum: ['ok', 'error'] })
  config!: 'ok' | 'error';

  @ApiProperty({ enum: ['ok', 'error'] })
  database!: 'ok' | 'error';

  @ApiProperty({ enum: ['ok', 'error'] })
  migrations!: 'ok' | 'error';

  @ApiProperty({ enum: ['ok', 'error'] })
  queue!: 'ok' | 'error';

  @ApiProperty({ enum: ['ok', 'error'], description: 'Sprint 2: конфигурация/доступность эмбеддингов' })
  embeddings!: 'ok' | 'error';

  @ApiProperty({ enum: ['ok', 'error'], description: 'Sprint 2: доступность приватного bucket RAG (S3/MinIO)' })
  s3!: 'ok' | 'error';
}

export class WorkerHealthDto {
  @ApiPropertyOptional({ nullable: true, type: String })
  last_heartbeat_at!: string | null;

  @ApiProperty()
  online!: boolean;

  @ApiProperty()
  stale_after_ms!: number;
}

export class HealthReadyDto {
  @ApiProperty({ enum: ['ok', 'error'] })
  status!: 'ok' | 'error';

  @ApiProperty()
  version!: string;

  @ApiProperty({ description: 'Полный APP_COMMIT_SHA (как передан в env)' })
  commit!: string;

  @ApiProperty({ type: HealthChecksDto })
  checks!: HealthChecksDto;

  @ApiProperty({ type: WorkerHealthDto })
  worker!: WorkerHealthDto;

  @ApiPropertyOptional({ type: [String], description: 'Без секретов' })
  errors?: string[];
}
