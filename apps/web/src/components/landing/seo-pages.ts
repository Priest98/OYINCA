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
  {
    slug: 'tiktok-approval-workflow',
    title: 'TikTok approval workflow',
    description: 'Review every TikTok post before it goes live. Oyinca prepares the caption, hashtags and time, and nothing posts until you approve it. Free plan, no card.',
    h1: 'Approve every TikTok post before it goes live.',
    lede: 'Oyinca prepares the post. You decide. Nothing reaches TikTok until you say so.',
    sections: [
      {
        heading: 'One place to review, edit and approve',
        body: [
          'Each upload becomes a ready post with a caption, hashtags and a suggested time. It waits in your review list. You can change the caption, choose who can view it, turn comments, duets and stitches on or off, and move the time.',
          'If you do not approve a post, it does not go out.',
        ],
      },
      {
        heading: 'Built for TikTok’s own rules',
        body: ['TikTok expects the creator to confirm each post. Even with Autopilot on a paid plan, every TikTok post still waits for one tap from you before it goes out at the planned time.'],
        points: [{ title: 'You choose who sees it', text: 'Set the audience before each post.' }, { title: 'You choose the interactions', text: 'Comments, duets and stitches are yours to switch on or off.' }, { title: 'You can say it is promotional', text: 'Disclose promotional content before posting.' }],
      },
      {
        heading: 'It learns from your edits',
        body: ['When you shorten captions, drop emojis or soften promotional wording a few times, Oyinca starts writing that way. You can also set words it should never use.'],
      },
    ],
    faq: [
      { q: 'Can anything post without my approval?', a: 'No. Every TikTok post waits until you approve it.' },
      { q: 'Can I edit the caption before it posts?', a: 'Yes. You can edit the caption, hashtags, audience and time.' },
      { q: 'What does Autopilot change?', a: 'On paid plans Oyinca plans and schedules for you. Each TikTok post still needs one tap from you.' },
    ],
  },
  {
    slug: 'tiktok-captions-for-business',
    title: 'TikTok captions for your business',
    description: 'How to write TikTok captions for a small business, and how Oyinca writes them for you in your brand’s voice. Free plan, you approve every post.',
    h1: 'TikTok captions for your business, written for you.',
    lede: 'A good caption is short, says what the video is about and tells people what to do next. Oyinca writes that for each upload, and you approve it.',
    sections: [
      {
        heading: 'What a good business caption does',
        body: ['Start with what the video shows. Keep it short enough to read in a second. Add one clear next step, such as ordering, booking or following. Use 3 to 8 hashtags that match the topic instead of a long list.'],
      },
      {
        heading: 'How Oyinca writes yours',
        body: ['Oyinca looks at the video or photo, works out the topic and tone, and writes a caption and hashtags in your brand’s voice. Each one waits for your approval, so you can change a word or rewrite the whole thing.'],
        points: [{ title: 'Your voice', text: 'Set your tone and the words it should never use.' }, { title: 'Matched to the content', text: 'Written from what is in each upload.' }, { title: 'Gets closer over time', text: 'It learns from the edits you make.' }],
      },
    ],
    faq: [
      { q: 'How many hashtags does Oyinca add?', a: 'Between 3 and 8, matched to the topic of the upload.' },
      { q: 'Can I change the caption?', a: 'Yes. Every caption waits for your approval and you can edit it first.' },
      { q: 'Is there a free plan?', a: 'Yes. 20 posts a month for one TikTok account, no card needed.' },
    ],
  },
  {
    slug: 'how-often-to-post-on-tiktok',
    title: 'How often to post on TikTok',
    description: 'How to pick a TikTok posting rhythm you can keep, and how Oyinca plans and spaces your posts across the week. Free plan, you approve every post.',
    h1: 'How often should you post on TikTok?',
    lede: 'The best rhythm is the one you can keep. Posting a little every week beats posting a lot for three days and then stopping.',
    sections: [
      {
        heading: 'Pick a rhythm you can keep',
        body: ['Choose a number of posts per week that fits how much video you really make. If you film in one batch, plan the posts across the week instead of posting them all at once.'],
      },
      {
        heading: 'How Oyinca helps you keep it',
        body: ['Oyinca suggests posting times in your own time zone and spreads posts across the week so they do not pile up on one day. After posts go live it reads how they performed and uses that to plan the next ones.'],
        points: [{ title: 'Spread across the week', text: 'Posts are spaced out instead of bunched.' }, { title: 'Your time zone', text: 'Times are planned where you are.' }, { title: 'You approve each post', text: 'Nothing goes out until you say so.' }],
      },
    ],
    faq: [
      { q: 'Does Oyinca choose when to post?', a: 'Yes. It suggests times in your own time zone and you can change them.' },
      { q: 'How many posts does the Free plan include?', a: '20 posts a month for one TikTok account.' },
      { q: 'Does anything post without my approval?', a: 'No. Every TikTok post waits for your approval.' },
    ],
  },
  {
    slug: 'oyinca-vs-buffer',
    title: 'Oyinca vs Buffer for TikTok',
    description: 'Oyinca vs Buffer for TikTok. Buffer schedules finished posts across many networks; Oyinca is built only for TikTok and writes the caption for you. Free plan, no card.',
    h1: 'Oyinca vs Buffer for TikTok',
    lede: 'Buffer is a good scheduler for finished posts across many social networks. Oyinca does one thing: it manages your TikTok, writes the caption and hashtags, and posts after you approve.',
    sections: [
      {
        heading: 'The short version',
        body: ['If you post the same content to several networks and write your own captions, Buffer fits. If TikTok is your main channel and you want the caption, hashtags and posting time prepared for you, Oyinca fits. They solve different problems, and some people use both.'],
        points: [
          { title: 'Networks', text: 'Buffer covers many social networks. Oyinca covers TikTok only.' },
          { title: 'Captions', text: 'Oyinca reads each upload and writes the caption and 3 to 8 hashtags. With a scheduler you usually write them yourself.' },
          { title: 'Approval', text: 'Every Oyinca post waits for your approval, on the Free plan too.' },
          { title: 'Pricing', text: 'Oyinca has a Free plan with one brand, one TikTok account and 20 posts a month, no card needed.' },
        ],
      },
      {
        heading: 'What Buffer does well',
        body: [
          'As of October 2026, Buffer’s own pages list a free plan for 3 channels with a limit of 10 scheduled posts per channel, and paid plans priced per channel. Approval workflows sit on its Team plan. Check Buffer’s pricing page for current numbers, because they change.',
          'Buffer can publish to TikTok directly or send a phone notification. For posts that use TikTok music, Buffer says the post goes out as a notification you finish in the TikTok app.',
        ],
      },
      {
        heading: 'Where Oyinca is different',
        body: ['Oyinca is not a general scheduler. You upload a video or photo, Oyinca works out what it is about, writes the caption in your brand’s voice, suggests a posting time in your own time zone and holds the post for your approval. It posts through TikTok’s official posting API and then reads how the post did to improve the next draft.'],
      },
    ],
    faq: [
      { q: 'Can I use Oyinca for Instagram or YouTube?', a: 'No. Oyinca publishes to TikTok only.' },
      { q: 'Does Oyinca write captions?', a: 'Yes. It writes a caption and 3 to 8 hashtags for each upload, and you can edit them before approving.' },
      { q: 'Is there a free plan?', a: 'Yes. One brand, one TikTok account and 20 posts a month, with no card needed.' },
      { q: 'Does anything post without my approval?', a: 'No. Every TikTok post waits for your approval.' },
    ],
  },
  {
    slug: 'oyinca-vs-hootsuite',
    title: 'Oyinca vs Hootsuite for TikTok',
    description: 'Oyinca vs Hootsuite for TikTok. Hootsuite is a large team platform priced per user in dollars; Oyinca is built only for TikTok and writes the caption for you. Free plan, no card.',
    h1: 'Oyinca vs Hootsuite for TikTok',
    lede: 'Hootsuite is a large social media platform for teams, with an inbox, listening and reporting across many networks. Oyinca does one thing: it manages your TikTok, writes the caption and hashtags, and posts after you approve.',
    sections: [
      {
        heading: 'The short version',
        body: ['If you run several networks with a team and need an inbox, listening and reports, Hootsuite fits. If TikTok is your main channel and you want the caption, hashtags and posting time prepared for you, Oyinca fits. They are built for different jobs.'],
        points: [
          { title: 'Scope', text: 'Hootsuite covers many networks and team workflows. Oyinca covers TikTok only.' },
          { title: 'Captions', text: 'Oyinca reads each upload and writes the caption and 3 to 8 hashtags, and you edit them before approving.' },
          { title: 'Approval', text: 'Every Oyinca post waits for your approval, on the Free plan too.' },
          { title: 'Pricing', text: 'Oyinca has a Free plan with one brand, one TikTok account and 20 posts a month, no card needed.' },
        ],
      },
      {
        heading: 'What Hootsuite does well',
        body: [
          'As of November 2026, Hootsuite’s own plans page lists Standard at US$99 per user per month, Professional at US$199 and Advanced at US$399, with prices in US dollars and based on annual billing. Standard covers up to 10 social accounts, and there is a 14-day free trial.',
          'Hootsuite’s page lists post approval workflows on Advanced and Enterprise, not on Standard or Professional. It also includes a shared inbox, social listening, reporting and ad tools. Hootsuite lists TikTok among the networks it gives recommended posting times for. Check Hootsuite’s pricing page for current numbers, because they change.',
        ],
      },
      {
        heading: 'Where Oyinca is different',
        body: ['Oyinca is not a general platform. You upload a video or photo, Oyinca works out what it is about, writes the caption in your brand’s voice, suggests a posting time in your own time zone and holds the post for your approval. It posts through TikTok’s official posting API and then reads how the post did to improve the next draft.'],
      },
      {
        heading: 'Which one fits you',
        body: ['A solo creator or small business whose main channel is TikTok usually does not need an enterprise inbox or listening tools. A team that manages many networks and needs those tools will get more from Hootsuite. Some people use both.'],
      },
    ],
    faq: [
      { q: 'Can I use Oyinca for Instagram or YouTube?', a: 'No. Oyinca publishes to TikTok only.' },
      { q: 'Does Oyinca write captions?', a: 'Yes. It writes a caption and 3 to 8 hashtags for each upload, and you can edit them before approving.' },
      { q: 'Is there a free plan?', a: 'Yes. One brand, one TikTok account and 20 posts a month, with no card needed.' },
      { q: 'Does anything post without my approval?', a: 'No. Every TikTok post waits for your approval.' },
    ],
  },
  {
    slug: 'oyinca-vs-tiktok-scheduler',
    title: 'Oyinca vs TikTok’s own scheduler',
    description: 'TikTok has a free built-in scheduler for finished videos. Here is what it does, what it does not, and where Oyinca adds captions, hashtags and approval. Free plan, no card.',
    h1: 'Oyinca vs TikTok’s own scheduler',
    lede: 'TikTok’s built-in scheduler is free and handles finished videos. Oyinca adds the parts around the video: the caption, the hashtags, the timing and an approval step.',
    sections: [
      {
        heading: 'What TikTok’s scheduler gives you',
        body: [
          'TikTok’s Help Center describes a scheduler on desktop web for Business Accounts. You upload a finished video and pick a time ahead of posting. It costs nothing.',
          'Other tools’ guides, as of October 2026, note that it handles videos rather than photo carousels, and that a scheduled post can be deleted but not edited. TikTok’s rules change, so check your own account for the current limits.',
        ],
      },
      {
        heading: 'What Oyinca adds',
        body: ['Oyinca writes the caption and 3 to 8 hashtags from what is in your upload, suggests a posting time in your time zone, and keeps every post in an approval queue where you can edit it first. It supports photos as well as videos, and it learns from your edits, such as shorter captions or fewer emojis.'],
        points: [
          { title: 'Caption and hashtags', text: 'Written for you, editable before you approve.' },
          { title: 'Approval queue', text: 'Choose who can view each post and whether comments, duets and stitches are allowed.' },
          { title: 'Photos and videos', text: 'Upload either, up to 1 GB.' },
          { title: 'Learns from edits', text: 'It adapts to how you change its drafts.' },
        ],
      },
      {
        heading: 'When TikTok’s own scheduler is enough',
        body: ['If you only post a few finished videos a week, already write your own captions, and have a Business Account, the built-in scheduler may be all you need. Oyinca is for people who want the writing and planning handled too.'],
      },
    ],
    faq: [
      { q: 'Is Oyinca a replacement for TikTok?', a: 'No. Oyinca prepares and schedules posts, then posts to your TikTok account through TikTok’s official posting API.' },
      { q: 'Does Oyinca work with photo posts?', a: 'Yes. You can upload photos as well as videos.' },
      { q: 'How much does Oyinca cost?', a: 'There is a Free plan with 20 posts a month for one TikTok account, no card needed. Paid plans add more posts and brands.' },
    ],
  },
];

export function seoPage(slug: string): SeoPage {
  const page = SEO_PAGES.find((p) => p.slug === slug);
  if (!page) throw new Error(`Unknown SEO page ${slug}`);
  return page;
}
