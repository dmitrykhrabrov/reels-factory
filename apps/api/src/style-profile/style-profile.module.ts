import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module';
import { ProfileModule } from '../profile/profile.module';
import { StyleProfileController } from './style-profile.controller';
import { StyleProfileService } from './style-profile.service';

@Module({
  imports: [AiModule, ProfileModule],
  controllers: [StyleProfileController],
  providers: [StyleProfileService],
  exports: [StyleProfileService],
})
export class StyleProfileModule {}
