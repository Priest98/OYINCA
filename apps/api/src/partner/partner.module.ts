import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { MediaModule } from '../media/media.module';
import { PartnerConnectController, PartnerController, PartnerTokenController, PartnerTokenExchangeController } from './partner.controller';
import { PartnerService } from './partner.service';
import { PartnerTokenGuard } from './partner-token.guard';

@Module({
  imports: [PrismaModule, MediaModule],
  controllers: [PartnerController, PartnerTokenController, PartnerConnectController, PartnerTokenExchangeController],
  providers: [PartnerService, PartnerTokenGuard],
})
export class PartnerModule {}
