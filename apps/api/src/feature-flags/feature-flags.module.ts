import { Global, Module } from '@nestjs/common';
import { FeatureFlagsService } from './feature-flags.service';

/** Global so auth, billing, engine and publishing can check switches without import cycles. */
@Global()
@Module({ providers: [FeatureFlagsService], exports: [FeatureFlagsService] })
export class FeatureFlagsModule {}
