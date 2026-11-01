import { ArrayMaxSize, ArrayMinSize, Equals, IsArray, IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * Early access application: business owners who run their own pages and
 * people who run pages for clients (freelancers, small agencies). Option
 * lists mirror apps/web/src/components/marketing/EarlyAccessApplication.tsx.
 */
export const MANAGES_FOR = ['My business', 'Clients', 'Both'] as const;
export const ACCOUNT_BANDS = ['1', '2–3', '4–6', '7–10', '11+'] as const;
export const PLATFORMS = ['TikTok', 'Instagram', 'Facebook', 'WhatsApp Business', 'X', 'LinkedIn', 'YouTube'] as const;
export const FEE_BANDS = ['Under ₦30k', '₦30k–₦50k', '₦50k–₦100k', '₦100k–₦150k', 'Over ₦150k'] as const;
export const APPROVAL_METHODS = ['WhatsApp', 'Email', 'Google Drive', 'Calls', 'They don’t'] as const;
export const YES_MAYBE_NO = ['Yes', 'Maybe', 'No'] as const;
export const PRICE_ANSWERS = ['Yes', 'Only if cheaper', 'No'] as const;
// Selection: can they keep posting for the whole trial? (Content that only
// exists as TikTok drafts can't be uploaded until it's saved to the device.)
export const CONTENT_READINESS = ['30+ days ready', '14–29 days ready', 'Under 14 days, but I can create more', 'Not yet'] as const;
export const CONTENT_LOCATION = ['On my phone or computer', 'Google Drive or cloud', 'Only in TikTok drafts', 'I create as I go'] as const;

export class OperatorApplicationDto {
  @IsString() @MinLength(2) @MaxLength(120)
  fullName!: string;

  @IsEmail() @MaxLength(200)
  email!: string;

  // Digits, spaces, brackets, dashes and an optional leading +.
  @Matches(/^\+?[0-9 ()-]{7,20}$/, { message: 'Enter your WhatsApp number with country code.' })
  whatsappNumber!: string;

  @IsString() @MaxLength(80)
  country!: string;

  @IsOptional() @IsString() @MaxLength(80)
  city?: string;

  @IsIn(MANAGES_FOR as unknown as string[])
  managesFor!: string;

  @IsIn(ACCOUNT_BANDS as unknown as string[])
  clientsManaged!: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(PLATFORMS.length) @IsIn(PLATFORMS as unknown as string[], { each: true })
  platforms!: string[];

  @IsString() @MinLength(2) @MaxLength(300)
  clientIndustries!: string;

  // Required when they manage for clients (checked in the service).
  @IsOptional() @IsIn(FEE_BANDS as unknown as string[])
  feePerClient?: string;

  @IsOptional() @IsIn(APPROVAL_METHODS as unknown as string[])
  approvalMethod?: string;

  @IsIn(CONTENT_READINESS as unknown as string[])
  contentReadiness!: string;

  @IsIn(CONTENT_LOCATION as unknown as string[])
  contentLocation!: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(12) @IsString({ each: true }) @MaxLength(120, { each: true })
  timeSinks!: string[];

  @IsString() @MinLength(5) @MaxLength(1000)
  biggestHeadache!: string;

  @IsIn(YES_MAYBE_NO as unknown as string[])
  willConnectThree!: string;

  @IsIn(YES_MAYBE_NO as unknown as string[])
  willJoinFeedbackCalls!: string;

  @IsIn(PRICE_ANSWERS as unknown as string[])
  priceResponse!: string;

  @IsOptional() @IsString() @MaxLength(300)
  priceComment?: string;

  @Equals(true, { message: 'Confirm you only connect accounts you’re allowed to manage.' })
  consentAuthorised!: boolean;

  @Equals(true, { message: 'Agree to how Oyinca uses your data.' })
  consentData!: boolean;

  @IsOptional() @IsString() @MaxLength(100)
  utmSource?: string;

  @IsOptional() @IsString() @MaxLength(100)
  utmMedium?: string;

  @IsOptional() @IsString() @MaxLength(100)
  utmCampaign?: string;
}

/** The price each audience is asked about (also shown on the form). */
export function priceAskedFor(managesFor: string): string {
  return managesFor === 'My business' ? '₦20,000 a month' : '₦12,000 a month per client account (min. 3)';
}
