# 02 · Product demo: upload to TikTok

Target 40 s (allowed 30–45 s) · 1080×1920 · 30 fps · silent preview first, then original score + subtle UI sounds.

## Honesty rules for this film
- Every product shot is the real Oyinca interface on oyinca.com.
- Steps 1–4 were recorded live on 15 Oct 2026 in the owner's own workspace ("Adam olayinka", Pro). The caption and hashtags on screen are what Oyinca actually generated for the uploaded image.
- Step 5 (TikTok Direct Post) is shown **only** if it is recorded live and the post is then confirmed on TikTok. Until the TikTok audit passes, a real post can only be "Only me" (private), and the film says so.
- If step 5 cannot be recorded, the film uses the labelled demo-brand capture ("Lumen & Co.", fictional, API answered in the browser) with an on-screen label **"Demo brand · illustration"** and never says the post was published.
- No customer data, no tokens, no account IDs, no email addresses on screen. The browser bar is cropped out.

## Blocker (as of 15 Oct, 17:4x)
The "Adam olayinka" workspace has no TikTok connection ("TikTok (not connected)" in the editor). The TikTok-connected workspace belongs to a different login, which returns 403 to this browser session. Claude cannot enter passwords. Either connect TikTok in this workspace, or sign Chrome into the other login, then Claude records step 5 with confirmation before pressing Share.

## Beats
| # | Time | Picture (source) | On-screen text |
|---|---|---|---|
| 0 | 0.0–2.5 | Ivory card, monogram draws its ring | "From upload to TikTok." / *"You stay in control."* |
| 1 | 2.5–8.0 | **Live** Create page → file chosen → progress checklist ticks (live/01–03) | "1 · Upload a photo or video" |
| 2 | 8.0–15.0 | **Live** Approval queue card: thumbnail, caption, 5 hashtags, planned time (live/04); slow push into caption | "2 · Oyinca writes the caption and hashtags" |
| 3 | 15.0–21.0 | **Live** Edit view: caption field, hashtags, date and time, Cancel / Save (live/05–06) | "3 · Change anything first" |
| 4 | 21.0–27.0 | **Live** queue card, focus on "Approve & Continue" | "4 · Nothing goes out until you approve it" |
| 5 | 27.0–35.0 | **Live Direct Post if recorded and verified**: privacy choice, Share, then the private post on TikTok. **Otherwise** demo-brand Direct Post panel with label | "5 · Posted to TikTok with the settings you chose" (live only) · or "5 · Share to TikTok when you're ready" + "Demo brand · illustration" |
| 6 | 35.0–40.0 | End card | OYINCA · "Start with one video." · *oyinca.com* |

Captions are burned in (TikTok users watch muted); safe zones: nothing important in the top 220 px or bottom 420 px of 1920, or the right 140 px.

## Live capture files (`captures/app/live/`, gitignored)
01-create-empty · 02-upload-progress-1…4 · 03-upload-done · 04-approval-caption · 05-edit-caption · 06-edit-controls-tiktok-not-connected

The captures are 1366×623 browser screenshots. In the 9:16 frame they are cropped to the region that matters and shown at about 1:1, so the text stays sharp. For the final cut I will recapture the same pages at CSS zoom 1.5 for crisper type (same live pages, same data).
