import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

// Security audit fix (4.1): same rationale as posts/dto.ts.

export class UpdateGoogleFolderDto {
  @IsOptional()
  @IsString()
  brandId?: string;

  @IsString()
  @IsNotEmpty()
  folderId!: string;

  @IsOptional()
  @IsString()
  folderName?: string;
}

/** Shared by both instagram/refresh and tiktok/refresh -- identical shape. */
export class RefreshAccountDto {
  @IsString()
  @IsNotEmpty()
  accountId!: string;
}

export class RenameAccountDto {
  @IsString()
  @IsNotEmpty()
  handle!: string;

  @IsOptional()
  @IsString()
  brandId?: string;
}

/** The code and state TikTok returned, carried to the signed-in finish step. */
export class FinishTikTokLinkDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  state!: string;
}
