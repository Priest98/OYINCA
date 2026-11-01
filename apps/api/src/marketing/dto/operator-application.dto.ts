import { ArrayMaxSize, ArrayMinSize, Equals, IsArray, IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * Founding operator application: freelance social media managers and small
 * agencies who run social accounts for clients. Option lists mirror
 * apps/web/src/components/marketing/FoundingOperatorForm.tsx exactly.
 */
export const OPERATOR_ROLES = [
  'Freelance social media manager',
  'Agency owner or team (2–10 people)',
  'In-house marketer',
  'Business owner running my own pages',
  'Creator',
] as const;
export const OPERATOR_CLIENT_BANDS = ['1', '2–3', '4–6', '7–10', '11+'] as const;
export const OPERATOR_PLATFORMS = ['TikTok', 'Instagram', 'Facebook', 'WhatsApp Business', 'X', 'LinkedIn', 'YouTube'] as const;
export const OPERATOR_FEE_BANDS = ['Under ₦30,000', '₦30,000–₦50,000', '₦50,000–₦100,000', '₦100,000–₦150,000', 'Over ₦150,000', 'I don’t charge per client'] as const;
export const OPERATOR_ANSWERS = ['Yes', 'Maybe', 'No'] as const;
export const OPERATOR_PRICE_ANSWERS = ['Yes, that works', 'Only at a lower price', 'No'] as const;

export class OperatorApplicationDto {
  @IsString() @MinLength(2) @MaxLength(120)
  fullName!: string;

  @IsEmail() @MaxLength(200)
  email!: string;

  // Digits, spaces, brackets, dashes and an optional leading +.
  @Matches(/^\+?[0-9 ()-]{7,20}$/, { message: 'Enter a WhatsApp number with country code, e.g. +234 801 234 5678.' })
  whatsappNumber!: string;

  @IsString() @MaxLength(80)
  country!: string;

  @IsOptional() @IsString() @MaxLength(80)
  city?: string;

  @IsIn(OPERATOR_ROLES as unknown as string[])
  role!: string;

  @IsIn(OPERATOR_CLIENT_BANDS as unknown as string[])
  clientsManaged!: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(OPERATOR_PLATFORMS.length) @IsIn(OPERATOR_PLATFORMS as unknown as string[], { each: true })
  platforms!: string[];

  @IsString() @MinLength(2) @MaxLength(300)
  clientIndustries!: string;

  @IsIn(OPERATOR_FEE_BANDS as unknown as string[])
  feePerClient!: string;

  @IsOptional() @IsString() @MaxLength(300)
  currentTools?: string;

  @IsOptional() @IsString() @MaxLength(300)
  portfolioLink?: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(12) @IsString({ each: true }) @MaxLength(120, { each: true })
  timeSinks!: string[];

  @IsString() @MaxLength(120)
  approvalMethod!: string;

  @IsString() @MaxLength(120)
  reportingMethod!: string;

  @IsString() @MinLength(5) @MaxLength(1000)
  biggestHeadache!: string;

  @IsIn(OPERATOR_ANSWERS as unknown as string[])
  willConnectThree!: string;

  @IsIn(OPERATOR_ANSWERS as unknown as string[])
  willJoinFeedbackCalls!: string;

  @IsIn(OPERATOR_PRICE_ANSWERS as unknown as string[])
  priceResponse!: string;

  @IsOptional() @IsString() @MaxLength(300)
  priceComment?: string;

  @Equals(true, { message: 'Confirm you are authorised to manage the accounts you connect.' })
  consentAuthorised!: boolean;

  @Equals(true, { message: 'Agree to how Oyinca uses usage data during the founding programme.' })
  consentData!: boolean;

  @IsOptional() @IsString() @MaxLength(100)
  utmSource?: string;

  @IsOptional() @IsString() @MaxLength(100)
  utmMedium?: string;

  @IsOptional() @IsString() @MaxLength(100)
  utmCampaign?: string;
}
