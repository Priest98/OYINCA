import { IsEmail, IsNotEmpty, IsOptional, IsString, MinLength, MaxLength, IsBoolean, Matches, Equals } from 'class-validator';

// The mail library re-parses addresses: a quoted local part such as
// "a@evil.example x"@oyinca.com passes a default IsEmail check but is delivered to
// a@evil.example. Accept only plain local@domain addresses so the address we
// store is the address that receives the mail.
const PLAIN_EMAIL = /^[^\s"<>(),;:\\\[\]@]+@[^\s"<>(),;:\\\[\]@]+\.[^\s"<>(),;:\\\[\]@]+$/;
const EMAIL_OPTIONS = { allow_display_name: false, allow_ip_domain: false, blacklisted_chars: '"' } as const;

// Security audit fix (4.1): UpdateOnboardingDto added -- was previously an
// inline @Body() object-literal type with zero runtime validation.
export class UpdateOnboardingDto {
  @IsOptional()
  @IsBoolean()
  completed?: boolean;

  @IsOptional()
  @IsBoolean()
  skipped?: boolean;

  @IsOptional()
  @IsBoolean()
  restart?: boolean;
}

export class RegisterDto {
  @IsEmail(EMAIL_OPTIONS, { message: 'Enter a valid email address.' })
  @Matches(PLAIN_EMAIL, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  @IsNotEmpty()
  email!: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  password!: string;

  @IsString()
  @IsNotEmpty()
  fullName!: string;

  /** The person confirmed they are 16 or older and agreed to the Terms and Privacy Policy. */
  @Equals(true, { message: 'Confirm you are 16 or older and agree to the Terms and Privacy Policy.' })
  acceptedTerms!: boolean;
}

export class LoginDto {
  @IsEmail(EMAIL_OPTIONS, { message: 'Enter a valid email address.' })
  @Matches(PLAIN_EMAIL, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  @IsNotEmpty()
  email!: string;

  @IsString()
  @IsNotEmpty()
  password!: string;

  @IsBoolean()
  @IsOptional()
  rememberMe?: boolean;
}

export class ForgotPasswordDto {
  @IsEmail(EMAIL_OPTIONS, { message: 'Enter a valid email address.' })
  @Matches(PLAIN_EMAIL, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  @IsNotEmpty()
  email!: string;
}

export class ResetPasswordDto {
  @IsString()
  @IsNotEmpty()
  token!: string;

  @IsString()
  @IsNotEmpty()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  newPassword!: string;
}

export class VerifyEmailDto {
  @IsString()
  @IsNotEmpty()
  token!: string;

  // The password chosen at signup. Required to activate a pending signup so
  // that only the person who knows the credential stored with this link (and
  // controls the inbox) can activate it. Optional only for legacy links.
  @IsOptional()
  @IsString()
  @MaxLength(200)
  password?: string;
}

export class ResendVerificationDto {
  @IsEmail(EMAIL_OPTIONS, { message: 'Enter a valid email address.' })
  @Matches(PLAIN_EMAIL, { message: 'Enter a valid email address.' })
  @MaxLength(254)
  @IsNotEmpty()
  email!: string;
}
