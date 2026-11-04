import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PlanTier, SubscriptionStatus, PostStatus, ConnectionStatus, Prisma } from '@prisma/client';

/**
 * Backs the Admin dashboard's Customers list + detail pages -- every
 * organization on the platform (the billing unit, per Subscription's doc
 * comment), cross-org, same guard as the rest of AdminModule.
 */
type PostRow = {
  id: string; brandId: string; caption: string; status: string; postType: string;
  scheduledAt: Date | null; publishedAt: Date | null; createdAt: Date;
  targets: { id: string; platform: string }[];
};
type VideoRow = { postTargetId: string | null; views: number; likes: number; comments: number; shares: number; lastSyncedAt: Date };
export type CustomerPostItem = {
  id: string; brand: string; caption: string; status: string; postType: string; platform: string | null;
  scheduledAt: Date | null; publishedAt: Date | null; createdAt: Date;
  stats: { views: number; likes: number; comments: number; shares: number; syncedAt: Date } | null;
};
export type CustomerPostPage = { items: CustomerPostItem[]; total: number; page: number; limit: number };

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: { page: number; limit: number; plan?: PlanTier; status?: SubscriptionStatus; search?: string }) {
    const { page, limit, plan, status, search } = params;

    // Search matches the workspace name or slug, or the email or name of
    // its owner or any member (admins usually start from an email).
    const term = search?.trim();
    let matchingUserIds: string[] = [];
    if (term) {
      const users = (await this.prisma.user.findMany({
        where: { OR: [{ email: { contains: term, mode: 'insensitive' } }, { fullName: { contains: term, mode: 'insensitive' } }] },
        select: { id: true },
        take: 200,
      })) as { id: string }[];
      matchingUserIds = users.map((u) => u.id);
    }
    const and: Prisma.OrganizationWhereInput[] = [];
    if (term) {
      and.push({
        OR: [
          { name: { contains: term, mode: 'insensitive' } },
          { slug: { contains: term, mode: 'insensitive' } },
          ...(matchingUserIds.length ? [{ ownerId: { in: matchingUserIds } }, { members: { some: { userId: { in: matchingUserIds } } } }] : []),
        ],
      });
    }
    if (plan || status) {
      const filter: Prisma.OrganizationWhereInput = { subscription: { is: { ...(plan ? { plan } : {}), ...(status ? { status } : {}) } } };
      // A workspace with no subscription record yet is on Free (Active).
      const includesMissing = (!plan || plan === PlanTier.FREE) && (!status || status === SubscriptionStatus.ACTIVE);
      and.push(includesMissing ? { OR: [filter, { subscription: { is: null } }] } : filter);
    }
    const where: Prisma.OrganizationWhereInput = and.length ? { AND: and } : {};

    const [total, organizations] = await Promise.all([
      this.prisma.organization.count({ where }),
      this.prisma.organization.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          name: true,
          slug: true,
          ownerId: true,
          createdAt: true,
          subscription: { select: { plan: true, status: true, currency: true, currentPeriodEnd: true } },
          _count: { select: { brands: true, members: true } },
        },
      }),
    ]);

    // Organization.ownerId is a plain column, not a Prisma relation (see
    // schema.prisma) -- batch-resolve owner emails in one query rather than
    // N+1ing a findUnique per row.
    const ownerIds = [...new Set(organizations.map((o) => o.ownerId))];
    const owners = ownerIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, email: true, fullName: true } })
      : [];
    const ownerById = new Map(owners.map((o) => [o.id, o]));

    return {
      total,
      page,
      limit,
      customers: organizations.map((org) => ({
        id: org.id,
        name: org.name,
        slug: org.slug,
        createdAt: org.createdAt,
        owner: ownerById.get(org.ownerId) ?? null,
        brandCount: org._count.brands,
        memberCount: org._count.members,
        plan: org.subscription?.plan ?? PlanTier.FREE,
        subscriptionStatus: org.subscription?.status ?? null,
        currency: org.subscription?.currency ?? null,
        currentPeriodEnd: org.subscription?.currentPeriodEnd ?? null,
      })),
    };
  }

  async getOne(id: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id },
      include: {
        subscription: true,
        brands: { select: { id: true, name: true, industry: true, timezone: true, createdAt: true } },
        members: {
          select: {
            id: true,
            userId: true,
            role: true,
            createdAt: true,
            user: { select: { id: true, email: true, fullName: true, lastLogin: true } },
          },
        },
      },
    });
    if (!org) throw new NotFoundException('Customer not found.');

    const owner = await this.prisma.user.findUnique({
      where: { id: org.ownerId },
      select: { id: true, email: true, fullName: true, lastLogin: true, createdAt: true, suspendedAt: true, suspendedReason: true },
    });

    const brandIds = org.brands.map((b) => b.id);

    let publishedLast30d = 0;
    let publishedAllTime = 0;
    if (brandIds.length) {
      const since30: Date = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      publishedLast30d = await this.prisma.post.count({ where: { brandId: { in: brandIds }, status: PostStatus.PUBLISHED, publishedAt: { gte: since30 } } });
      publishedAllTime = await this.prisma.post.count({ where: { brandId: { in: brandIds }, status: PostStatus.PUBLISHED } });
    }
    const [failedPosts, publishedLast7d, expiredConnections, lastPost] = brandIds.length
      ? await Promise.all([
          this.prisma.post.count({ where: { brandId: { in: brandIds }, status: PostStatus.FAILED } }),
          this.prisma.post.count({
            where: {
              brandId: { in: brandIds },
              status: PostStatus.PUBLISHED,
              publishedAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
            },
          }),
          this.prisma.socialAccount.count({ where: { brandId: { in: brandIds }, status: ConnectionStatus.EXPIRED } }),
          this.prisma.post.findFirst({
            where: { brandId: { in: brandIds } },
            orderBy: { updatedAt: 'desc' },
            select: { updatedAt: true },
          }),
        ])
      : [0, 0, 0, null];

    // While suspended: scheduled posts waiting, and how many are already over
    // an hour late (those go back to the approval queue on reactivation).
    let held = { waiting: 0, late: 0 };
    if (owner?.suspendedAt && brandIds.length) {
      const now = Date.now();
      held = {
        waiting: await this.prisma.post.count({ where: { brandId: { in: brandIds }, status: PostStatus.SCHEDULED } }),
        late: await this.prisma.post.count({ where: { brandId: { in: brandIds }, status: PostStatus.SCHEDULED, scheduledAt: { lt: new Date(now - 60 * 60 * 1000) } } }),
      };
    }

    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      createdAt: org.createdAt,
      held,
      owner,
      subscription: org.subscription,
      brands: org.brands,
      members: org.members,
      activity: {
        failedPostsAllTime: failedPosts,
        publishedLast7d,
        publishedLast30d,
        publishedAllTime,
        expiredConnections,
        lastActivityAt: lastPost?.updatedAt ?? null,
      },
    };
  }

  /**
   * A customer's posts for the admin page, newest first, any age. `days`
   * limits to posts scheduled or published in that many days (omit for all
   * time). Each row carries the latest TikTok counts when the video has synced.
   */
  async listPosts(id: string, params: { days?: number; status?: PostStatus; page: number; limit: number }): Promise<CustomerPostPage> {
    const org = await this.prisma.organization.findUnique({ where: { id }, select: { brands: { select: { id: true, name: true } } } });
    if (!org) throw new NotFoundException('Customer not found.');
    const brandIds: string[] = org.brands.map((b) => b.id);
    const brandName = new Map<string, string>(org.brands.map((b) => [b.id, b.name] as [string, string]));
    if (!brandIds.length) return { items: [], total: 0, page: params.page, limit: params.limit };

    const where: Prisma.PostWhereInput = { brandId: { in: brandIds } };
    if (params.status) where.status = params.status;
    if (params.days) {
      const since: Date = new Date(Date.now() - params.days * 24 * 60 * 60 * 1000);
      where.OR = [{ publishedAt: { gte: since } }, { publishedAt: null, scheduledAt: { gte: since } }, { publishedAt: null, scheduledAt: null, createdAt: { gte: since } }];
    }
    const orderBy: Prisma.PostOrderByWithRelationInput[] = [
      { publishedAt: { sort: 'desc', nulls: 'last' } },
      { scheduledAt: { sort: 'desc', nulls: 'last' } },
      { createdAt: 'desc' },
    ];
    const total: number = await this.prisma.post.count({ where });
    const posts = (await this.prisma.post.findMany({
      where,
      orderBy,
      skip: (params.page - 1) * params.limit,
      take: params.limit,
      select: {
        id: true, brandId: true, caption: true, status: true, postType: true, scheduledAt: true, publishedAt: true, createdAt: true,
        targets: { select: { id: true, platform: true } },
      },
    })) as unknown as PostRow[];

    const targetIds: string[] = [];
    for (const p of posts) for (const t of p.targets) targetIds.push(t.id);
    const videos = (targetIds.length
      ? await this.prisma.platformVideo.findMany({
          where: { postTargetId: { in: targetIds } },
          select: { postTargetId: true, views: true, likes: true, comments: true, shares: true, lastSyncedAt: true },
        })
      : []) as unknown as VideoRow[];
    const videoByTarget = new Map<string, VideoRow>();
    for (const v of videos) if (v.postTargetId) videoByTarget.set(v.postTargetId, v);

    const items: CustomerPostItem[] = posts.map((p) => {
      let v: VideoRow | undefined;
      for (const t of p.targets) { v = videoByTarget.get(t.id); if (v) break; }
      return {
        id: p.id, brand: brandName.get(p.brandId) ?? '', caption: p.caption.slice(0, 200), status: p.status, postType: p.postType,
        platform: p.targets[0]?.platform ?? null, scheduledAt: p.scheduledAt, publishedAt: p.publishedAt, createdAt: p.createdAt,
        stats: v ? { views: v.views, likes: v.likes, comments: v.comments, shares: v.shares, syncedAt: v.lastSyncedAt } : null,
      };
    });
    return { items, total, page: params.page, limit: params.limit };
  }
}
