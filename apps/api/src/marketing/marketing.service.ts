import { Injectable, ConflictException, NotFoundException, BadRequestException } from '@nestjs/common';
import { grantEarlyAccessPro } from '../billing/early-access-grant';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../capabilities/notifications/notification.service';
import { EarlyAccessSignupDto } from './dto/early-access-signup.dto';
import { CreatorApplicationDto } from './dto/creator-application.dto';
import { ACCOUNT_BANDS, CONTENT_LOCATION, CONTENT_READINESS, FEE_BANDS, MANAGES_FOR, OperatorApplicationDto, PRICE_ANSWERS, YES_MAYBE_NO, priceAskedFor } from './dto/operator-application.dto';
import { AttributionEventDto } from './dto/attribution-event.dto';
import * as crypto from 'crypto';

export const EARLY_ACCESS_PLACES = 15;

@Injectable()
export class MarketingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
  ) {}

  /**
   * Helper to generate a clean, readable unique referral code (e.g., OYC-7X9K2A)
   */
  private generateReferralCode(): string {
    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code = 'OYC-';
    for (let i = 0; i < 6; i++) {
      // Referral codes are public lookup keys (GET early-access/:code), so use a CSPRNG.
      code += chars.charAt(crypto.randomInt(chars.length));
    }
    return code;
  }

  /**
   * Evaluates milestone rewards based on verified referral count
   */
  private evaluateRewardTier(referralCount: number): string {
    if (referralCount >= 25) return 'PRO_3_MONTHS';
    if (referralCount >= 10) return 'FOUNDING_BADGE';
    if (referralCount >= 3) return 'PRIORITY_ACCESS';
    return 'NONE';
  }

  /**
   * Calculates the internal qualification score out of 100 for Founding TikTok Creator applicants
   */
  private calculateCreatorScore(dto: CreatorApplicationDto): { score: number; breakdown: Record<string, number> } {
    let audienceScore = 10;
    const range = (dto.followerRange || '').toUpperCase();
    if (range.includes('500K') || range.includes('100K')) audienceScore = 20;
    else if (range.includes('50K') || range.includes('10K')) audienceScore = 18;
    else if (range.includes('5K')) audienceScore = 15;
    else if (range.includes('1K')) audienceScore = 12;

    let engagementScore = 12;
    if (dto.averageViews && (dto.averageViews.includes('10K') || dto.averageViews.includes('50K') || dto.averageViews.includes('100K'))) {
      engagementScore = 20;
    } else if (dto.averageViews && dto.averageViews.includes('1K')) {
      engagementScore = 16;
    }

    let consistencyScore = 10;
    const freq = (dto.postingFrequency || '').toLowerCase();
    if (freq.includes('daily') || freq.includes('multiple') || freq.includes('day')) consistencyScore = 15;
    else if (freq.includes('week') || freq.includes('3-4')) consistencyScore = 12;

    let nicheScore = 10;
    const niche = (dto.niche || '').toLowerCase();
    const highPriorityNiches = ['business', 'entrepreneurship', 'marketing', 'tech', 'fashion', 'beauty', 'education', 'creator', 'fitness'];
    if (highPriorityNiches.some((n) => niche.includes(n))) nicheScore = 15;

    let willingnessScore = 5;
    if (dto.willingToTest7Days === 'YES' && dto.willingAutopilotChallenge === 'YES') willingnessScore = 15;
    else if (dto.willingToTest7Days === 'YES' || dto.willingAutopilotChallenge === 'YES') willingnessScore = 10;

    let communicationScore = 5;
    if ((dto.whyJoin?.length || 0) > 20 && (dto.biggestProblem?.length || 0) > 20) communicationScore = 10;

    let growthScore = 3;
    if (dto.accountsManagedCount > 1 || dto.videosPerWeek >= 5) growthScore = 5;

    const totalScore = audienceScore + engagementScore + consistencyScore + nicheScore + willingnessScore + communicationScore + growthScore;

    return {
      score: Math.min(100, Math.max(0, totalScore)),
      breakdown: {
        audienceQuality: audienceScore,
        engagement: engagementScore,
        contentConsistency: consistencyScore,
        nicheRelevance: nicheScore,
        willingnessToTest: willingnessScore,
        communication: communicationScore,
        growthPotential: growthScore,
      },
    };
  }

  // ==========================================
  // EARLY ACCESS WAITLIST METHODS
  // ==========================================

  async registerEarlyAccess(dto: EarlyAccessSignupDto) {
    const existing = await this.prisma.earlyAccessSignup.findUnique({
      where: { email: dto.email.toLowerCase().trim() },
    });

    // These forms are anonymous, and anyone can type anyone's email. A repeat
    // submission therefore returns nothing from the stored record.
    if (existing) {
      return {
        isExisting: true,
        message: "This email is already on the Oyinca Early Access waitlist.",
      };
    }

    let referrerSignup = null;
    if (dto.referralCode) {
      referrerSignup = await this.prisma.earlyAccessSignup.findUnique({
        where: { referralCode: dto.referralCode.trim().toUpperCase() },
      });
    }

    let referralCode = this.generateReferralCode();
    let isUnique = false;
    let attempts = 0;
    while (!isUnique && attempts < 10) {
      const found = await this.prisma.earlyAccessSignup.findUnique({ where: { referralCode } });
      if (!found) isUnique = true;
      else {
        referralCode = this.generateReferralCode();
        attempts++;
      }
    }

    const currentCount = await this.prisma.earlyAccessSignup.count();
    const position = currentCount + 1;

    const signup = await this.prisma.earlyAccessSignup.create({
      data: {
        fullName: dto.fullName.trim(),
        email: dto.email.toLowerCase().trim(),
        tiktokUsername: dto.tiktokUsername.trim(),
        tiktokProfileUrl: dto.tiktokProfileUrl?.trim() || null,
        followerRange: dto.followerRange,
        niche: dto.niche,
        postingFrequency: dto.postingFrequency,
        country: dto.country,
        biggestProblem: dto.biggestProblem,
        automationWish: dto.automationWish,
        heardFrom: dto.heardFrom,
        preferredNextPlatform: dto.preferredNextPlatform || null,
        referralCode,
        referredById: referrerSignup ? referrerSignup.id : null,
        position,
        utmSource: dto.utmSource || null,
        utmMedium: dto.utmMedium || null,
        utmCampaign: dto.utmCampaign || null,
      },
    });

    if (referrerSignup) {
      const newRef = referrerSignup.referralCount + 1;
      const newTier = this.evaluateRewardTier(newRef);
      await this.prisma.earlyAccessSignup.update({
        where: { id: referrerSignup.id },
        data: {
          referralCount: newRef,
          rewardTier: newTier,
        },
      });
    }

    const updatedTotalCount = currentCount + 1;

    // Send Real-time Notification to Telegram
    const telegramMessage = [
      `🚀 <b>NEW OYINCA EARLY ACCESS SIGNUP</b>`,
      ``,
      `<b>Position:</b> #${position}`,
      `<b>Name:</b> ${dto.fullName.trim()}`,
      `<b>Email:</b> ${dto.email.toLowerCase().trim()}`,
      `<b>TikTok:</b> @${dto.tiktokUsername.trim()}`,
      `<b>Followers:</b> ${dto.followerRange}`,
      `<b>Niche:</b> ${dto.niche}`,
      `<b>Country:</b> ${dto.country}`,
      `<b>Source:</b> ${dto.heardFrom || 'Direct'}`,
      `<b>Referral Code:</b> ${referralCode}`,
    ].join('\n');
    this.notifications.notify({ event: 'marketing.early_access_signup', audience: 'admin', recipient: {}, title: 'New Oyinca Early Access Signup', body: telegramMessage.replace(/<[^>]+>/g, '') }).catch(() => {});

    return {
      isExisting: false,
      // Only what the submitter's own confirmation screen shows.
      signup: {
        fullName: signup.fullName,
        position: signup.position,
        referralCode: signup.referralCode,
        referralCount: signup.referralCount,
        rewardTier: signup.rewardTier,
      },
      totalCount: updatedTotalCount,
      message: "You're in! 🚀 Welcome to Oyinca Early Access.",
    };
  }

  async getEarlyAccessStatus(referralCode: string) {
    const signup = await this.prisma.earlyAccessSignup.findUnique({
      where: { referralCode: referralCode.trim().toUpperCase() },
      include: {
        referrals: {
          select: {
            id: true,
            fullName: true,
            createdAt: true,
          },
        },
      },
    });

    if (!signup) {
      throw new NotFoundException('Referral code not found');
    }

    const totalCount = await this.prisma.earlyAccessSignup.count();

    return {
      position: signup.position,
      totalSignups: totalCount,
      referralCode: signup.referralCode,
      referralCount: signup.referralCount,
      rewardTier: signup.rewardTier,
      fullName: signup.fullName,
      createdAt: signup.createdAt,
    };
  }

  // ==========================================
  // FOUNDING TIKTOK CREATOR PROGRAM METHODS
  // ==========================================

  async applyFoundingCreator(dto: CreatorApplicationDto) {
    const existing = await this.prisma.foundingCreatorApplication.findUnique({
      where: { email: dto.email.toLowerCase().trim() },
    });

    if (existing) {
      return {
        isExisting: true,
        message: 'A Founding TikTok Creator application for this email has already been received.',
      };
    }

    const { score, breakdown } = this.calculateCreatorScore(dto);

    let initialStatus = 'CREATOR_REVIEW';
    if (score >= 75 && dto.willingToTest7Days === 'YES') {
      const acceptedCount = await this.prisma.foundingCreatorApplication.count({
        where: { status: 'ACCEPTED' },
      });
      if (acceptedCount < 25) {
        initialStatus = 'ACCEPTED';
      }
    } else if (score < 45) {
      initialStatus = 'EARLY_ACCESS';
    }

    const application = await this.prisma.foundingCreatorApplication.create({
      data: {
        fullName: dto.fullName.trim(),
        email: dto.email.toLowerCase().trim(),
        country: dto.country,
        preferredContact: dto.preferredContact,
        tiktokUsername: dto.tiktokUsername.trim(),
        tiktokProfileUrl: dto.tiktokProfileUrl?.trim() || `https://www.tiktok.com/@${dto.tiktokUsername.replace(/^@/, '').trim()}`,
        followerRange: dto.followerRange,
        averageViews: dto.averageViews || null,
        postingFrequency: dto.postingFrequency,
        niche: dto.niche,
        accountsManagedCount: dto.accountsManagedCount || 1,
        sampleVideoUrls: dto.sampleVideoUrls || [],
        currentWorkflow: dto.currentWorkflow || 'N/A',
        timeConsumingPart: dto.timeConsumingPart || 'N/A',
        videosPerWeek: dto.videosPerWeek || 5,
        usesExistingTools: dto.usesExistingTools || null,
        whyJoin: dto.whyJoin || 'N/A',
        biggestProblem: dto.biggestProblem || 'N/A',
        workflowToRemove: dto.workflowToRemove || 'N/A',
        willingToTest7Days: dto.willingToTest7Days,
        willingAutopilotChallenge: dto.willingAutopilotChallenge,
        internalScore: score,
        scoreBreakdown: breakdown,
        status: initialStatus,
      },
    });

    // Send Real-time Notification to Telegram
    const telegramMessage = [
      `🌟 <b>NEW FOUNDING TIKTOK CREATOR APPLICATION</b>`,
      ``,
      `<b>Name:</b> ${dto.fullName.trim()}`,
      `<b>Email:</b> ${dto.email.toLowerCase().trim()}`,
      `<b>TikTok:</b> @${dto.tiktokUsername.trim()} (${dto.followerRange})`,
      `<b>Score:</b> ${score}/100`,
      `<b>Status Outcome:</b> ${initialStatus}`,
      `<b>Country:</b> ${dto.country}`,
      `<b>Contact:</b> ${dto.preferredContact}`,
    ].join('\n');
    this.notifications.notify({ event: 'marketing.creator_application', audience: 'admin', recipient: {}, title: 'New Founding Creator Application', body: telegramMessage.replace(/<[^>]+>/g, '') }).catch(() => {});

    return {
      isExisting: false,
      // Never internalScore, scoreBreakdown, cohortRole or adminNotes.
      application: { id: application.id, status: application.status, preferredContact: application.preferredContact },
      message: 'Application submitted successfully! Our team will review your channel details.',
    };
  }

  // ==========================================
  // FOUNDING MEMBER PROGRAM (business owners and client managers)
  // ==========================================

  /**
   * Deterministic fit score out of 100: how many accounts they run, whether
   * they run them for clients, TikTok use (the platform Oyinca publishes to
   * today) and their commitment.
   */
  /**
   * Out of 100. Content readiness carries the most weight: a member who
   * can't keep posting through the trial gives us no data.
   */
  calculateOperatorScore(dto: OperatorApplicationDto): { score: number; breakdown: Record<string, number> } {
    const accounts = ({ '1': 5, '2–3': 10, '4–6': 17, '7–10': 20, '11+': 20 } as Record<string, number>)[dto.clientsManaged] ?? 0;
    const audience = dto.managesFor === 'My business' ? 6 : 10;
    const tiktok = dto.platforms.includes('TikTok') ? 10 : 0;
    const readiness = ({ '30+ days ready': 25, '14–29 days ready': 18, 'Under 14 days, but I can create more': 10 } as Record<string, number>)[dto.contentReadiness] ?? 0;
    const location = ({ 'On my phone or computer': 5, 'Google Drive or cloud': 5, 'I create as I go': 3, 'Only in TikTok drafts': 1 } as Record<string, number>)[dto.contentLocation] ?? 0;
    const connect = dto.willConnectThree === 'Yes' ? 10 : dto.willConnectThree === 'Maybe' ? 5 : 0;
    const calls = dto.willJoinFeedbackCalls === 'Yes' ? 5 : dto.willJoinFeedbackCalls === 'Maybe' ? 2 : 0;
    const price = dto.priceResponse === 'Yes' ? 15 : dto.priceResponse === 'Only if cheaper' ? 7 : 0;
    const breakdown = { accounts, audience, tiktok, readiness, location, connect, calls, price };
    return { score: Object.values(breakdown).reduce((s, v) => s + v, 0), breakdown };
  }

  /**
   * Early access takes EARLY_ACCESS_PLACES people. Every application from the
   * current form (BUSINESS or OPERATOR) holds a place unless an admin
   * declines it, so declining someone reopens one place.
   */
  private readonly placesWhere = { applicantType: { in: ['BUSINESS', 'OPERATOR'] }, status: { not: 'REJECTED' } };

  async getEarlyAccessAvailability() {
    const taken = await this.prisma.foundingCreatorApplication.count({ where: this.placesWhere });
    const remaining = Math.max(EARLY_ACCESS_PLACES - taken, 0);
    return { places: EARLY_ACCESS_PLACES, taken: Math.min(taken, EARLY_ACCESS_PLACES), remaining, open: remaining > 0 };
  }

  async applyEarlyAccess(dto: OperatorApplicationDto) {
    const forClients = dto.managesFor !== 'My business';
    if (forClients && !dto.feePerClient) throw new BadRequestException('Choose what you charge per client.');

    const email = dto.email.toLowerCase().trim();
    const existing = await this.prisma.foundingCreatorApplication.findUnique({ where: { email } });
    if (existing) {
      return { isExisting: true, message: 'We already have your application. We’ll message you on WhatsApp.' };
    }

    const { score, breakdown } = this.calculateOperatorScore(dto);
    const location = [dto.city?.trim(), dto.country.trim()].filter(Boolean).join(', ');
    const whatsapp = dto.whatsappNumber.replace(/[^\d+]/g, '');
    const priceAsked = priceAskedFor(dto.managesFor);
    const profile = {
      managesFor: dto.managesFor, accountsManaged: dto.clientsManaged, platforms: dto.platforms, businessTypes: dto.clientIndustries.trim(),
      feePerClient: forClients ? dto.feePerClient ?? null : null, approvalMethod: forClients ? dto.approvalMethod ?? null : null,
      contentReadiness: dto.contentReadiness, contentLocation: dto.contentLocation,
      timeSinks: dto.timeSinks, biggestHeadache: dto.biggestHeadache.trim(),
      willConnectAccounts: dto.willConnectThree, willJoinFeedbackCalls: dto.willJoinFeedbackCalls,
      priceAsked, priceResponse: dto.priceResponse, priceComment: dto.priceComment?.trim() || null,
      consentAuthorised: true, consentData: true, consentedAt: new Date().toISOString(),
    };

    // Every early access member is chosen by hand, so nothing is auto-accepted.
    // Legacy columns carry readable summaries for the existing admin views.
    // Serialised with an advisory lock so two people can't take the last place.
    const application = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('early_access_places'))`;
      const taken = await tx.foundingCreatorApplication.count({ where: this.placesWhere });
      if (taken >= EARLY_ACCESS_PLACES) {
        throw new ConflictException({ code: 'EARLY_ACCESS_FULL', message: 'Early access is full. Check back later.' });
      }
      const placeNumber = (await tx.foundingCreatorApplication.count({ where: { applicantType: { in: ['BUSINESS', 'OPERATOR'] } } })) + 1;
      return tx.foundingCreatorApplication.create({
      data: {
        applicantType: forClients ? 'OPERATOR' : 'BUSINESS',
        fullName: dto.fullName.trim(),
        email,
        whatsappNumber: whatsapp,
        country: location || dto.country,
        preferredContact: 'WhatsApp',
        tiktokUsername: '',
        tiktokProfileUrl: '',
        followerRange: `${dto.clientsManaged} accounts`,
        averageViews: profile.feePerClient,
        postingFrequency: dto.platforms.join(', '),
        niche: profile.businessTypes,
        accountsManagedCount: parseInt(dto.clientsManaged, 10) || 1,
        sampleVideoUrls: [],
        currentWorkflow: profile.approvalMethod ? `Client approvals: ${profile.approvalMethod}` : 'N/A',
        timeConsumingPart: dto.timeSinks.join(', '),
        videosPerWeek: 1,
        whyJoin: `Manages for: ${dto.managesFor}`,
        biggestProblem: profile.biggestHeadache,
        workflowToRemove: `Price (${priceAsked}): ${dto.priceResponse}${profile.priceComment ? ` (${profile.priceComment})` : ''}`,
        willingToTest7Days: dto.willConnectThree,
        willingAutopilotChallenge: dto.willJoinFeedbackCalls,
        internalScore: score,
        scoreBreakdown: breakdown,
        status: 'CREATOR_REVIEW',
        operatorProfile: { ...profile, placeNumber },
        utmSource: dto.utmSource || null,
        utmMedium: dto.utmMedium || null,
        utmCampaign: dto.utmCampaign || null,
      },
    });
    });
    const placeNumber = (application.operatorProfile as { placeNumber?: number } | null)?.placeNumber ?? null;

    const message = [
      `NEW EARLY ACCESS APPLICATION · #${placeNumber} of ${EARLY_ACCESS_PLACES}`,
      '',
      `Name: ${application.fullName}`,
      `WhatsApp: ${whatsapp}`,
      `Email: ${email}`,
      `Manages for: ${dto.managesFor} · ${dto.clientsManaged} accounts · ${dto.platforms.join(', ')}`,
      ...(forClients ? [`Fee per client: ${dto.feePerClient}`] : []),
      `Content: ${dto.contentReadiness} · ${dto.contentLocation}`,
      `Connect accounts: ${dto.willConnectThree} · Calls: ${dto.willJoinFeedbackCalls} · ${priceAsked}: ${dto.priceResponse}`,
      `Score: ${score}/100 · ${location}`,
    ].join('\n');
    this.notifications.notify({ event: 'marketing.creator_application', audience: 'admin', recipient: {}, title: 'New early access application', body: message }).catch(() => {});

    return {
      isExisting: false,
      application: { id: application.id, status: application.status, preferredContact: application.preferredContact },
      placeNumber,
      places: EARLY_ACCESS_PLACES,
      message: 'Application received. We’ll message you on WhatsApp.',
    };
  }

  // ==========================================
  // MARKETING ATTRIBUTION TRACKING
  // ==========================================

  async recordAttributionEvent(dto: AttributionEventDto) {
    return this.prisma.marketingAttributionEvent.create({
      data: {
        sessionId: dto.sessionId,
        eventType: dto.eventType,
        landingPage: dto.landingPage,
        referrerUrl: dto.referrerUrl || null,
        utmSource: dto.utmSource || null,
        utmMedium: dto.utmMedium || null,
        utmCampaign: dto.utmCampaign || null,
        signupId: dto.signupId || null,
        creatorAppId: dto.creatorAppId || null,
      },
    });
  }

  // ==========================================
  // ADMIN MARKETING METRICS
  // ==========================================

  async getAdminStats() {
    const totalEarlyAccess = await this.prisma.earlyAccessSignup.count();

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const startOfWeek = new Date();
    startOfWeek.setDate(startOfWeek.getDate() - 7);

    const todayEarlyAccess = await this.prisma.earlyAccessSignup.count({
      where: { createdAt: { gte: startOfToday } },
    });

    const thisWeekEarlyAccess = await this.prisma.earlyAccessSignup.count({
      where: { createdAt: { gte: startOfWeek } },
    });

    const totalApplications = await this.prisma.foundingCreatorApplication.count();
    const acceptedCount = await this.prisma.foundingCreatorApplication.count({
      where: { status: 'ACCEPTED' },
    });
    const reviewCount = await this.prisma.foundingCreatorApplication.count({
      where: { status: 'CREATOR_REVIEW' },
    });

    const recentEarlyAccess = await this.prisma.earlyAccessSignup.findMany({
      take: 10,
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        fullName: true,
        email: true,
        tiktokUsername: true,
        position: true,
        followerRange: true,
        niche: true,
        country: true,
        referralCount: true,
        createdAt: true,
      },
    });

    const recentCreators = await this.prisma.foundingCreatorApplication.findMany({
      take: 10,
      orderBy: { internalScore: 'desc' },
      select: {
        id: true,
        fullName: true,
        email: true,
        tiktokUsername: true,
        tiktokProfileUrl: true,
        followerRange: true,
        niche: true,
        internalScore: true,
        status: true,
        applicantType: true,
        whatsappNumber: true,
        createdAt: true,
      },
    });

    return {
      earlyAccess: {
        total: totalEarlyAccess,
        today: todayEarlyAccess,
        thisWeek: thisWeekEarlyAccess,
        targetRange: '100–500',
        recent: recentEarlyAccess,
      },
      foundingCreators: {
        totalApplications,
        accepted: acceptedCount,
        underReview: reviewCount,
        cohortTarget: 25,
        recent: recentCreators,
      },
    };
  }

  /**
   * Early access applications (business owners and page managers) for the
   * admin dashboard: counts behind each chart plus the applicant list.
   * The cohort is small (tens to hundreds), so it aggregates in memory.
   */
  async getEarlyAccessSummary(now = new Date()) {
    const rows = await this.prisma.foundingCreatorApplication.findMany({
      where: { applicantType: { in: ['BUSINESS', 'OPERATOR'] } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, fullName: true, email: true, whatsappNumber: true, country: true, status: true, internalScore: true, applicantType: true, operatorProfile: true, adminNotes: true, createdAt: true },
    });
    const count = (values: (string | null | undefined)[], order?: readonly string[]) => {
      const m = new Map<string, number>();
      for (const v of values) if (v) m.set(v, (m.get(v) ?? 0) + 1);
      const list = [...m.entries()].map(([label, value]) => ({ label, value }));
      return order ? list.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label)) : list.sort((a, b) => b.value - a.value);
    };
    const profiles = rows.map((r) => ((r.operatorProfile && typeof r.operatorProfile === 'object') ? r.operatorProfile : {}) as Record<string, any>);
    const days: { label: string; value: number }[] = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10);
      days.push({ label: d, value: 0 });
    }
    for (const r of rows) {
      const d = days.find((x) => x.label === r.createdAt.toISOString().slice(0, 10));
      if (d) d.value += 1;
    }
    const scoreBand = (s: number) => (s >= 80 ? '80–100' : s >= 60 ? '60–79' : s >= 40 ? '40–59' : 'Under 40');
    const emails = rows.map((r) => r.email);
    const users = emails.length ? await this.prisma.user.findMany({ where: { email: { in: emails } }, select: { email: true } }) : [];
    const registered = new Set(users.map((u) => u.email));

    const availability = await this.getEarlyAccessAvailability();
    return {
      ...availability,
      total: rows.length,
      thisWeek: rows.filter((r) => now.getTime() - r.createdAt.getTime() < 7 * 86_400_000).length,
      byStatus: count(rows.map((r) => r.status)),
      perDay: days,
      managesFor: count(profiles.map((p) => p.managesFor), MANAGES_FOR),
      accounts: count(profiles.map((p) => p.accountsManaged), ACCOUNT_BANDS),
      platforms: count(profiles.flatMap((p) => (Array.isArray(p.platforms) ? p.platforms : []))),
      contentReadiness: count(profiles.map((p) => p.contentReadiness), CONTENT_READINESS),
      contentLocation: count(profiles.map((p) => p.contentLocation), CONTENT_LOCATION),
      priceResponse: count(profiles.map((p) => p.priceResponse), PRICE_ANSWERS),
      fees: count(profiles.map((p) => p.feePerClient), FEE_BANDS),
      timeSinks: count(profiles.flatMap((p) => (Array.isArray(p.timeSinks) ? p.timeSinks : []))),
      willConnect: count(profiles.map((p) => p.willConnectAccounts), YES_MAYBE_NO),
      scores: count(rows.map((r) => scoreBand(r.internalScore ?? 0)), ['Under 40', '40–59', '60–79', '80–100']),
      applicants: rows.map((r, i) => {
        const p = profiles[i];
        return {
          id: r.id, fullName: r.fullName, email: r.email, whatsappNumber: r.whatsappNumber, location: r.country,
          status: r.status, score: r.internalScore, applicantType: r.applicantType, createdAt: r.createdAt,
          managesFor: p.managesFor ?? null, accounts: p.accountsManaged ?? null, platforms: p.platforms ?? [],
          businessTypes: p.businessTypes ?? null, contentReadiness: p.contentReadiness ?? null, contentLocation: p.contentLocation ?? null,
          priceResponse: p.priceResponse ?? null, priceComment: p.priceComment ?? null, biggestHeadache: p.biggestHeadache ?? null,
          feePerClient: p.feePerClient ?? null, proUntil: p.proUntil ?? null, placeNumber: p.placeNumber ?? null, registered: registered.has(r.email), adminNotes: r.adminNotes,
        };
      }),
    };
  }

  async getAdminEarlyAccessList(search?: string, limit = 50, page = 1) {
    const where: any = {};
    if (search && search.trim().length > 0) {
      const query = search.trim();
      where.OR = [
        { fullName: { contains: query, mode: 'insensitive' } },
        { email: { contains: query, mode: 'insensitive' } },
        { tiktokUsername: { contains: query, mode: 'insensitive' } },
      ];
    }

    const items = await this.prisma.earlyAccessSignup.findMany({
      where,
      orderBy: { position: 'asc' },
      take: limit,
      skip: (page - 1) * limit,
    });

    const total = await this.prisma.earlyAccessSignup.count({ where });

    return { items, total, limit, page };
  }

  async getAdminCreatorsList(status?: string, limit = 50, page = 1) {
    const where: any = {};
    if (status && status.trim().length > 0) {
      where.status = status.trim();
    }

    const items = await this.prisma.foundingCreatorApplication.findMany({
      where,
      orderBy: { internalScore: 'desc' },
      take: limit,
      skip: (page - 1) * limit,
    });

    const total = await this.prisma.foundingCreatorApplication.count({ where });

    return { items, total, limit, page };
  }

  async updateCreatorStatus(id: string, status: string, cohortRole?: string, adminNotes?: string) {
    if (!['CREATOR_REVIEW', 'ACCEPTED', 'REJECTED', 'WAITLISTED', 'EARLY_ACCESS'].includes(status)) {
      throw new BadRequestException('Unknown status.');
    }
    const existing = await this.prisma.foundingCreatorApplication.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Creator application not found');
    }

    const updated = await this.prisma.foundingCreatorApplication.update({
      where: { id },
      data: {
        status,
        cohortRole: cohortRole || existing.cohortRole,
        adminNotes: adminNotes || existing.adminNotes,
      },
    });
    // Accepting someone who already has an account upgrades them now; anyone
    // else is upgraded when they sign up with this email (AuthService).
    const grant = status === 'ACCEPTED' ? await grantEarlyAccessPro(this.prisma as any, updated.email) : null;
    return { ...updated, proGrant: grant };
  }
}
