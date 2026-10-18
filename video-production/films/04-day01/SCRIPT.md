# Day 01 — The invisible second job

Source: *Oyinca 30-Day Video Marketing Campaign*, Day 1. The four briefs were rewritten so they read naturally (the source document reused one template with the topic phrase pasted in).

All four are 1080×1920, 30 fps, text-led (they work muted), with an original synthesised score (`score.py`, no third-party music). Text is kept clear of TikTok's right-hand buttons and bottom caption area.

| # | File | Length | Slot | CTA |
|---|------|--------|------|-----|
| 1 | `oyinca-d01-1-second-job.mp4` | 21 s | Relatable / reach | What part of posting slows you down most? |
| 2 | `oyinca-d01-2-three-questions.mp4` | 31 s | Lesson / saves | Save this for your next post. |
| 3 | `oyinca-d01-3-after-hours.mp4` | 24 s | AI-cinematic / shares | Send this to a founder who does their own marketing. |
| 4 | `oyinca-d01-4-how-oyinca-works.mp4` | 30 s | Product / signups | See if it fits your workflow — oyinca.com |

## 1 · The second job
Nobody tells you running a business comes with a second job. → *Content.* → the to-do list: Orders, Customers, Stock, then Film it, Edit it, Write the caption, Find hashtags, Pick a time, Post it, Reply to comments ("+7 jobs nobody hired you for"). → Posting inconsistently isn't a discipline problem. It's a process problem. → Plan · Create · Publish. → What part of posting slows you down the most?

Caption: Running a business comes with a second job nobody mentions. What part of posting slows you down most? 👇 #smallbusiness #contentcreation #socialmediatips #oyinca

## 2 · Three questions
Before you post anything, answer three questions. 01 Who is this post for? (Not "everyone": busy parents who shop for the family at the weekend.) 02 What is its one job? Teach / Show / Build trust / Invite (this one shows how a dress is finished). 03 What should they do next? Comment, save or visit the shop: choose one. → A post that tries to do everything says nothing clearly. → Recap + "Save this for your next post."

Caption: Three questions to answer before you post anything. Save this for your next post. #contenttips #smallbusinesstips #socialmediamarketing #oyinca

## 3 · After hours (dramatization)
Labelled on screen throughout: "Dramatization · AI-generated scenes". The shop closed at seven. The posting still isn't done. → One caption. Fourth draft. → Nearly midnight. Still not posted. → What changes it: Plan the week once · Prepare posts in batches · Review, then schedule. → Build a system, not a daily emergency. → Send this to a founder who does their own marketing.

Scenes: four AI stills (Higgsfield, Z Image), animated with slow camera moves. No real customer, no product UI, no claims.
Caption: A dramatization of a very real evening. Send this to a founder who does their own marketing. #founderlife #smallbusinessowner #contentstrategy #oyinca · Turn on TikTok's AI-generated content label when posting.

## 4 · How Oyinca approaches it
One question decides what we build: does this make posting easier? → Step 1: Upload a photo or video. → Step 2: Oyinca drafts the caption and hashtags. You review and edit. → Step 3: Approve it, and it's scheduled. → Honest status: TikTok is still reviewing Oyinca; until then posts can only be visible to you ("Only me"). Nothing is posted without your approval. → See if it fits your workflow · oyinca.com

Screens: real Oyinca UI captured from the current build (18 Oct 2026) in a fictional demo workspace, labelled "Real Oyinca screens · demo workspace". Update the honest-status card once TikTok's review completes.
Caption: How Oyinca works today: upload, review the AI draft, approve. Honest status in the video. oyinca.com #oyinca #tiktokforbusiness #smallbusinesstools

## Rebuild
`python3 -m http.server 8790` in this folder, then `node render.cjs v1.html out.mp4 30`; score with `python3 score.py d01v1 21 v1.wav` and mux with ffmpeg (loudnorm −15 LUFS).
