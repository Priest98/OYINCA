/**
 * Search landing pages (one per search intent). Every claim here must stay
 * true of the product; keep them in step with faq-items.ts and
 * public/llms.txt. No invented numbers, ratings or customer quotes.
 */
export interface SeoSection { heading: string; body: string[]; points?: { title: string; text: string }[] }
export interface SeoPage {
  slug: string;
  /** <title> without the " · Oyinca" suffix, and the breadcrumb name. */
  title: string;
  description: string;
  h1: string;
  lede: string;
  sections: SeoSection[];
  faq: { q: string; a: string }[];
}

const STEPS = [
  { title: 'Upload', text: 'Add a video or photo from your phone or computer.' },
  { title: 'Oyinca prepares it', text: 'It looks at the content, writes a caption and 3 to 8 hashtags, and picks a posting time.' },
  { title: 'You approve', text: 'Edit anything, choose who can view it and whether comments, duets and stitches are on.' },
  { title: 'It posts', text: 'Oyinca posts to TikTok at the planned time through TikTok’s official posting API.' },
];
export const SEO_STEPS = STEPS;

export const SEO_PAGES: SeoPage[] = [
  {
    slug: 'tiktok-scheduler',
    title: 'TikTok scheduler with AI captions',
    description: 'Schedule TikTok posts from your phone or computer. Oyinca writes the caption and hashtags, suggests the best time and posts after you approve. Free plan, no card.',
    h1: 'Schedule TikTok posts without the late nights.',
    lede: 'Upload your videos once. Oyinca writes each caption, picks hashtags, suggests when to post and posts to TikTok on time, after you approve.',
    sections: [
      {
        heading: 'A TikTok scheduler that does the writing too',
        body: [
          'Most schedulers only hold a post until a time you choose. Oyinca also prepares the post: it watches your video, writes a caption in your brand’s voice, adds hashtags that match the topic and suggests a time when your audience is likely to be watching.',
          'You stay in charge. Nothing goes to TikTok until you approve it, and you can change the caption, the hashtags or the time first.',
        ],
      },
      {
        heading: 'Posting times that fit your audience',
        body: [
          'Oyinca suggests posting times in your own time zone and spreads posts across the week so they don’t pile up on one day. After your posts go live it reads how they performed and uses that to plan the next ones.',
        ],
        points: [
          { title: 'Your time zone', text: 'Times are planned where you are, not in a server’s clock.' },
          { title: 'A calendar you can scan', text: 'See what is scheduled, what is live and what didn’t publish, with the reason.' },
          { title: 'Retry when something fails', text: 'If TikTok refuses a post, Oyinca tells you why in plain words and lets you retry.' },
        ],
      },
      {
        heading: 'Built on TikTok’s official posting API',
        body: [
          'Oyinca connects through TikTok’s own permission screen and posts with the TikTok Content Posting API. It shows TikTok’s own choices before each post: who can view it, comments, duets and stitches, and promotional content disclosure.',
        ],
      },
    ],
    faq: [
      { q: 'Can I schedule TikTok posts for free?', a: 'Yes. The Free plan includes 20 posts a month for one TikTok account, with no card needed.' },
      { q: 'Does Oyinca post without my approval?', a: 'No. Every TikTok post waits for your approval. With Autopilot on a paid plan, Oyinca plans and schedules for you, and each TikTok post still needs one tap from you.' },
      { q: 'Can I schedule from my phone?', a: 'Yes. Oyinca works in your phone’s browser, so you can upload, review and approve on the go.' },
      { q: 'What happens if a post fails?', a: 'You see it under “Didn’t publish” with TikTok’s reason in plain words, and you can retry once it’s fixed.' },
    ],
  },
  {
    slug: 'tiktok-caption-generator',
    title: 'AI TikTok caption and hashtag generator',
    description: 'Oyinca writes TikTok captions and picks 3 to 8 hashtags from your actual video, in your brand’s voice, then posts after you approve. Start free.',
    h1: 'Captions and hashtags written from your video.',
    lede: 'Oyinca looks at what is in your video or photo, then writes a TikTok caption and picks hashtags that match it, in your brand’s voice.',
    sections: [
      {
        heading: 'Written from the content, not a template',
        body: [
          'Generic caption tools ask you to describe the post. Oyinca reads the upload itself: what is shown, the topic and the tone. The caption it writes is about this video, and the hashtags fit the topic instead of being the same tags every time.',
        ],
        points: [
          { title: 'Hook first', text: 'Captions open with a short line that makes people stay.' },
          { title: '3 to 8 hashtags', text: 'A mix that matches the topic, not a wall of tags.' },
          { title: 'Your words', text: 'Set words Oyinca should never use, and it avoids them.' },
        ],
      },
      {
        heading: 'It learns how you write',
        body: [
          'When you edit a caption, Oyinca notices. If you keep shortening captions, removing emojis or softening sales language, it starts writing that way, so each draft needs fewer changes than the last.',
        ],
      },
      {
        heading: 'From caption to posted, in one place',
        body: [
          'The caption is only half the job. Oyinca also suggests when to post and posts to TikTok after you approve, so you go from upload to scheduled in a few taps.',
        ],
      },
    ],
    faq: [
      { q: 'Is the TikTok caption generator free?', a: 'Yes. The Free plan includes 30 AI generations and 20 posts a month, with no card needed.' },
      { q: 'How many hashtags does Oyinca add?', a: 'Between 3 and 8, chosen to match the topic of the video or photo.' },
      { q: 'Can I edit the caption?', a: 'Yes. Every caption is a draft you can change before you approve it, and Oyinca learns from your edits.' },
      { q: 'Does it work for photos?', a: 'Yes. Oyinca writes captions for videos and photos, including posts with several photos.' },
    ],
  },
  {
    slug: 'ai-social-media-manager',
    title: 'AI social media manager for small businesses',
    description: 'Oyinca is an AI social media manager for TikTok: it prepares, schedules and posts your content, learns from results and keeps you in control. Free plan available.',
    h1: 'A social media manager that never misses a post.',
    lede: 'Oyinca does the daily work of a social media manager for your TikTok: captions, hashtags, timing, posting and learning from results. You film and approve.',
    sections: [
      {
        heading: 'What Oyinca takes off your plate',
        body: ['Running TikTok for a business is a second job. Oyinca handles the repetitive parts so you can spend your time on the product and the content itself.'],
        points: [
          { title: 'Planning', text: 'Suggests when to post and keeps a steady rhythm through the week.' },
          { title: 'Writing', text: 'Captions and hashtags in your brand’s voice for every upload.' },
          { title: 'Posting', text: 'Posts to TikTok on time, with the settings you chose.' },
          { title: 'Learning', text: 'Reads views, likes, comments and shares to improve the next posts.' },
        ],
      },
      {
        heading: 'You approve everything',
        body: [
          'An AI that posts for your business should never surprise you. Every post waits in your review list until you approve it. Autopilot, on paid plans, plans and schedules for you; TikTok posts still need one tap from you.',
        ],
      },
      {
        heading: 'Made for small teams and agencies',
        body: [
          'Start free with one brand. Paid plans add more posts each month and Autopilot; the Creator and Agency plans add more TikTok accounts, and the Agency plan adds separate workspaces for clients.',
        ],
      },
    ],
    faq: [
      { q: 'What is an AI social media manager?', a: 'Software that does the routine work of managing social accounts: writing captions, choosing hashtags, planning posting times, posting and reviewing results. Oyinca does this for TikTok and asks you to approve each post.' },
      { q: 'Which platforms does Oyinca support?', a: 'TikTok.' },
      { q: 'Can I manage several accounts?', a: 'Yes. The Creator plan manages two accounts, and the Agency plan adds separate workspaces for client brands.' },
      { q: 'Is my content private?', a: 'Yes. Your media and TikTok connection stay in your own workspace, connection tokens are encrypted, and you can disconnect TikTok at any time.' },
    ],
  },
  {
    slug: 'tiktok-marketing-nigeria',
    title: 'TikTok marketing tool for Nigerian businesses',
    description: 'Oyinca helps Nigerian businesses and creators post on TikTok consistently: AI captions and hashtags, posting times in Lagos time, prices in Naira and Paystack checkout.',
    h1: 'TikTok for Nigerian businesses, handled.',
    lede: 'Film your products and your day. Oyinca writes the captions, plans posts in Lagos time and posts to TikTok after you approve.',
    sections: [
      {
        heading: 'Built for how you sell on TikTok',
        body: [
          'Many Nigerian businesses sell through TikTok, but posting every day on top of running the business is hard. Oyinca turns a quick upload into a ready post: caption, hashtags and a posting time, waiting for your approval.',
        ],
        points: [
          { title: 'Lagos time', text: 'Posting times are planned in your own time zone, West Africa Time.' },
          { title: 'Prices in Naira', text: 'Plans show in Naira when you are in Nigeria, and checkout runs through Paystack.' },
          { title: 'From your phone', text: 'Upload, review and approve from your phone’s browser.' },
        ],
      },
      {
        heading: 'Post more often without hiring',
        body: [
          'Consistency is what grows a TikTok account. Oyinca keeps a steady posting rhythm, so your shop stays visible even on busy days, and it learns from each post which content works for your audience.',
        ],
      },
      {
        heading: 'Start free',
        body: ['The Free plan includes 20 posts a month for one TikTok account, with no card needed. Upgrade when you post more.'],
      },
    ],
    faq: [
      { q: 'Can I pay in Naira?', a: 'Yes. Prices show in Naira in Nigeria and checkout runs through Paystack.' },
      { q: 'Does Oyinca post at Nigerian times?', a: 'Yes. Posting times are planned in your own time zone.' },
      { q: 'Do I need a TikTok Business account?', a: 'No. Oyinca connects to your TikTok account through TikTok’s own permission screen.' },
      { q: 'Can an agency manage it for me?', a: 'Yes. The Agency plan has separate workspaces for each client brand.' },
    ],
  },
  {
    slug: 'how-to-schedule-tiktok-posts',
    title: 'How to schedule TikTok posts',
    description: 'Step-by-step: how to schedule TikTok posts from your phone or computer, with AI captions, hashtags and a posting time chosen for you. Free plan, no card.',
    h1: 'How to schedule TikTok posts.',
    lede: 'Scheduling means choosing a time for a video to go live without being there. Here is the quick way to do it, and how Oyinca does the writing for you.',
    sections: [
      {
        heading: 'The short version',
        body: ['Pick a scheduler that connects to TikTok through its official permission screen, upload your video, check the caption and hashtags, choose a time and approve. The post then goes live by itself.', 'With Oyinca the caption, hashtags and time are suggested for you, so scheduling takes a few taps instead of a few minutes.'],
      },
      {
        heading: 'What to check before you approve',
        body: ['Each post carries TikTok’s own settings. Oyinca shows them before posting so nothing is a surprise.'],
        points: [{ title: 'Who can view it', text: 'Choose the audience for each post.' }, { title: 'Comments, duets and stitches', text: 'Turn each on or off per post.' }, { title: 'Promotional content', text: 'Disclose it when the post promotes a product or brand.' }],
      },
      {
        heading: 'If a scheduled post fails',
        body: ['TikTok sometimes refuses a post. Oyinca lists it under “Didn’t publish” with the reason in plain words, and you can retry once it is fixed.'],
      },
    ],
    faq: [
      { q: 'Is scheduling TikTok posts allowed?', a: 'Yes, when a tool posts through TikTok’s official Content Posting API, as Oyinca does.' },
      { q: 'Can I schedule from my phone?', a: 'Yes. Oyinca works in your phone’s browser.' },
      { q: 'How many posts can I schedule for free?', a: 'The Free plan includes 20 posts a month for one TikTok account.' },
    ],
  },
  {
    slug: 'tiktok-hashtag-generator',
    title: 'TikTok hashtag generator',
    description: 'Oyinca picks 3 to 8 TikTok hashtags that match your video’s topic instead of repeating the same tags. Free plan, and you approve every post.',
    h1: 'Hashtags picked from what your video shows.',
    lede: 'Upload a video or photo and Oyinca chooses 3 to 8 hashtags that fit its topic, then posts to TikTok after you approve.',
    sections: [
      {
        heading: 'Matched to the content',
        body: ['Oyinca reads the upload itself, so the hashtags follow what is shown and said, not a fixed list. A cooking video and a fashion video get different tags.'],
      },
      {
        heading: 'Few, not a wall of tags',
        body: ['Each post gets between 3 and 8 hashtags. You can remove or add any before you approve.'],
        points: [{ title: 'Topic first', text: 'Tags reflect the subject of this post.' }, { title: 'Your rules', text: 'Set words Oyinca should never use and it avoids them.' }, { title: 'Learns from edits', text: 'If you keep removing certain tags, later drafts stop using them.' }],
      },
      {
        heading: 'From hashtags to posted',
        body: ['The hashtags come with the caption and a suggested posting time, so one upload becomes a ready post waiting for your approval.'],
      },
    ],
    faq: [
      { q: 'How many hashtags does Oyinca add?', a: 'Between 3 and 8 per post.' },
      { q: 'Can I change the hashtags?', a: 'Yes. Every post is a draft until you approve it.' },
      { q: 'Is the hashtag generator free?', a: 'Yes. The Free plan includes 30 AI generations a month, with no card needed.' },
    ],
  },
  {
    slug: 'tiktok-content-calendar',
    title: 'TikTok content calendar and planner',
    description: 'See every planned, live and failed TikTok post in one calendar. Oyinca suggests the times, writes the captions and posts after you approve. Free plan.',
    h1: 'A TikTok content calendar that fills itself in.',
    lede: 'Oyinca spreads your posts across the week, shows them in one calendar and keeps a steady rhythm, so you always know what goes live next.',
    sections: [
      {
        heading: 'One calendar for every post',
        body: ['See what is scheduled, what is live and what did not publish, with the reason, in your own time zone.'],
      },
      {
        heading: 'A steady rhythm',
        body: ['Oyinca spaces posts across the week so they do not pile up on one day. Consistency is what grows an account, and a calendar makes gaps easy to see.'],
        points: [{ title: 'Your time zone', text: 'Times are planned where you are.' }, { title: 'Spread across the week', text: 'Posts do not stack on one day.' }, { title: 'Change anything', text: 'Move or edit a post before you approve it.' }],
      },
      {
        heading: 'Planned from results',
        body: ['After posts go live Oyinca reads views, likes, comments and shares and uses them to plan the next ones.'],
      },
    ],
    faq: [
      { q: 'Can I see all my scheduled TikTok posts in one place?', a: 'Yes. The calendar shows scheduled, live and failed posts.' },
      { q: 'Does Oyinca plan the posting times?', a: 'Yes. It suggests times in your own time zone and you can change them.' },
      { q: 'Does anything post without my approval?', a: 'No. Every TikTok post waits for your approval.' },
    ],
  },
  {
    slug: 'tiktok-scheduler-nigeria',
    title: 'TikTok scheduler for Nigeria',
    description: 'Schedule TikTok posts in Lagos time with AI captions and hashtags. Prices in Naira, Paystack checkout, free plan with no card. You approve every post.',
    h1: 'Schedule TikTok posts in Lagos time.',
    lede: 'Upload your videos once. Oyinca writes the captions, plans each post in West Africa Time and posts to TikTok after you approve.',
    sections: [
      {
        heading: 'Planned in Lagos time',
        body: ['Posting times are planned in your own time zone, so a post set for the evening goes live in the evening where you are.'],
      },
      {
        heading: 'Pay in Naira',
        body: ['In Nigeria, plans show in Naira and checkout runs through Paystack. The Free plan needs no card.'],
        points: [{ title: 'Free plan', text: '20 posts a month for one TikTok account.' }, { title: 'Naira prices', text: 'Shown automatically in Nigeria.' }, { title: 'From your phone', text: 'Upload, review and approve in your phone’s browser.' }],
      },
      {
        heading: 'You stay in control',
        body: ['Nothing goes to TikTok until you approve it, and you can edit the caption, hashtags or time first.'],
      },
    ],
    faq: [
      { q: 'Does Oyinca work in Nigeria?', a: 'Yes. Times are planned in your time zone, prices show in Naira and checkout runs through Paystack.' },
      { q: 'Is there a free plan?', a: 'Yes. 20 posts a month for one TikTok account, no card needed.' },
      { q: 'Can I schedule from my phone?', a: 'Yes. Oyinca works in your phone’s browser.' },
    ],
  },
];

export function seoPage(slug: string): SeoPage {
  const page = SEO_PAGES.find((p) => p.slug === slug);
  if (!page) throw new Error(`Unknown SEO page ${slug}`);
  return page;
}
