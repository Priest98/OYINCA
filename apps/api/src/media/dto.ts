import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

// Security audit fix (4.1): same rationale as posts/dto.ts -- these were
// previously inline @Body() object-literal types with zero runtime
// validation. Intentionally NOT re-implementing the MIME-type allowlist
// here as a strict @IsIn -- MediaService.assertAllowedMimeType() already
// owns that check (case-insensitively, with its own user-facing error
// message) and is the single source of truth for it. Duplicating a
// case-sensitive version here would risk silently rejecting inputs the
// service would otherwise accept.

export class RegisterAssetDto {
  @IsOptional()
  @IsIn(['single', 'carousel'])
  mode?: 'single' | 'carousel';

  @IsString()
  @IsNotEmpty()
  url!: string;

  @IsNumber()
  @Min(0)
  size!: number;

  @IsString()
  @IsNotEmpty()
  mimeType!: string;

  @IsString()
  @IsNotEmpty()
  filename!: string;

  @IsOptional()
  @IsString()
  folderId?: string;
}

export class CreateFolderDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsOptional()
  @IsString()
  parentId?: string;
}

export class StartR2UploadDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  filename!: string;

  @IsString()
  @IsNotEmpty()
  mimeType!: string;

  @IsInt()
  @Min(1)
  size!: number;
}

export class R2UploadRefDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  key!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  uploadId!: string;
}

export class SignR2PartsDto extends R2UploadRefDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(64)
  @IsInt({ each: true })
  @Min(1, { each: true })
  partNumbers!: number[];
}

export class R2CompletedPartDto {
  @IsInt()
  @Min(1)
  partNumber!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  etag!: string;
}

export class CompleteR2UploadDto extends R2UploadRefDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10000)
  @ValidateNested({ each: true })
  @Type(() => R2CompletedPartDto)
  parts!: R2CompletedPartDto[];
}
