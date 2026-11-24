import { IsString, IsOptional, MaxLength } from 'class-validator';

export class AttributionEventDto {
  @MaxLength(200)
  @IsString()
  sessionId!: string;

  @MaxLength(200)
  @IsString()
  eventType!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  utmSource?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  utmMedium?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  utmCampaign?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  referrerUrl?: string;

  @MaxLength(200)
  @IsString()
  landingPage!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  signupId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  creatorAppId?: string;
}
