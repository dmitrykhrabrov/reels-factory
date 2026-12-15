import { Global, Module } from '@nestjs/common';
import { AppConfigService } from './config';

@Global()
@Module({
  providers: [AppConfigService],
  exports: [AppConfigService],
})
export class ConfigModule {}
