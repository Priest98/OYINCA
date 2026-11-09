import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module';
import { DigestController } from './digest.controller';
import { WeeklyDigestService } from './weekly-digest.service';

@Module({ imports: [EmailModule], controllers: [DigestController], providers: [WeeklyDigestService] })
export class DigestModule {}
