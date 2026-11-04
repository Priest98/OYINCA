import { ArrayMaxSize, ArrayMinSize, Equals, IsArray, IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

/**
 * Early access application (100 places, 2 months of Pro): creators, business
 * owners, personal brands and social media managers on TikTok. Collects what
 * selection needs (content ready, posting habit, commitment) and what Oyinca
 * needs to start writing in the brand's voice (niche, brand, audience,
 * content type, tone). Option lists mirror
 * apps/web/src/components/marketing/EarlyAccessApplication.tsx.
 */
export const DESCRIBES_YOU = ['Content creator', 'Business owner', 'Personal brand', 'Social media manager or agency', 'Other'] as const;
export const AGENCY = 'Social media manager or agency';
export const ACCOUNT_BANDS = ['1', '2–3', '4–6', '7–10', '11+'] as const;
export const NICHES = [
  'Education', 'Entertainment', 'Comedy', 'Fashion and beauty', 'Lifestyle', 'Business and entrepreneurship', 'Technology',
  'Food', 'Fitness and sports', 'Personal development', 'Religion and spirituality', 'Travel', 'Other',
] as const;
export const CONTENT_TYPES = ['Educational', 'Entertaining', 'Storytelling', 'Promotional', 'Tutorials', 'Reviews', 'Behind the scenes', 'Other'] as const;
export const TONES = ['Professional', 'Casual', 'Funny', 'Inspirational', 'Conversational', 'Bold and opinionated', 'Story-driven'] as const;
export const CONTENT_READINESS = [
  'Enough for 30+ days',
  'Enough for 14–29 days',
  'Enough for 7–13 days',
  'A few videos (under 7 days)',
  'Nothing ready, but I create regularly',
] as const;
export const VIDEOS_READY = ['None yet', '1–5', '6–10', '11–20', '21–30', 'More than 30'] as const;
export const POSTS_PER_WEEK = ['Less than once', '1–2', '3–5', '6–10', 'More than 10'] as const;
export const CHALLENGES = [
  'Finding time to post',
  'Writing captions and hashtags',
  'Remembering to publish',
  'Knowing the best time to post',
  'Managing several accounts',
  'Staying consistent',
] as const;
export const GOALS = ['Grow followers', 'Increase engagement', 'Generate leads', 'Drive sales', 'Build brand awareness', 'Build a community'] as const;
export const YES_MAYBE_NO = ['Yes', 'Maybe', 'No'] as const;
export const PRICE_ANSWERS = ['Yes', 'Only if cheaper', 'No'] as const;

export class OperatorApplicationDto {
  @IsString() @MinLength(2) @MaxLength(120)
  fullName!: string;

  @IsEmail() @MaxLength(200)
  email!: string;

  // Digits, spaces, brackets, dashes and an optional leading +.
  @Matches(/^\+?[0-9 ()-]{7,20}$/, { message: 'Enter your WhatsApp number with country code.' })
  whatsappNumber!: string;

  @IsOptional() @IsString() @MaxLength(80)
  country?: string;

  @IsIn(DESCRIBES_YOU as unknown as string[])
  describesYou!: string;

  // Only asked of social media managers and agencies.
  @IsOptional() @IsIn(ACCOUNT_BANDS as unknown as string[])
  accountsManaged?: string;

  // Letters, numbers, dots and underscores, with or without the @.
  @Matches(/^@?[A-Za-z0-9._]{2,24}$/, { message: 'Enter your TikTok username.' })
  tiktokUsername!: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(4) @IsIn(NICHES as unknown as string[], { each: true })
  niches!: string[];

  @IsString() @MinLength(5) @MaxLength(400)
  brandDescription!: string;

  @IsString() @MinLength(3) @MaxLength(300)
  targetAudience!: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(CONTENT_TYPES.length) @IsIn(CONTENT_TYPES as unknown as string[], { each: true })
  contentTypes!: string[];

  @IsIn(TONES as unknown as string[])
  tone!: string;

  @IsIn(CONTENT_READINESS as unknown as string[])
  contentReadiness!: string;

  @IsIn(VIDEOS_READY as unknown as string[])
  videosReady!: string;

  @IsIn(POSTS_PER_WEEK as unknown as string[])
  postsPerWeek!: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(CHALLENGES.length) @IsIn(CHALLENGES as unknown as string[], { each: true })
  challenges!: string[];

  @IsIn(GOALS as unknown as string[])
  goal!: string;

  @IsOptional() @IsString() @MaxLength(600)
  successIn30Days?: string;

  @IsIn(YES_MAYBE_NO as unknown as string[])
  willConnectTikTok!: string;

  @IsIn(YES_MAYBE_NO as unknown as string[])
  willUse30Days!: string;

  @IsIn(YES_MAYBE_NO as unknown as string[])
  willGiveFeedback!: string;

  // No longer asked (removed from the form 3 Nov 2026); accepted from older cached pages and ignored.
  @IsOptional() @IsIn(PRICE_ANSWERS as unknown as string[])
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

  /** Cloudflare Turnstile token; checked in the controller, never stored. */
  @IsOptional() @IsString() @MaxLength(2048)
  turnstileToken?: string;
}

/** The price each audience is asked about (also shown on the form). */
export function priceAskedFor(describesYou: string): string {
  return describesYou === AGENCY ? '₦12,000 a month per client account (min. 3)' : '₦20,000 a month';
}
