# Video upload and storage: architecture proposal · 6 November 2026

**Status: proposal for review. No code has been changed.**

## Summary

- **Bandwidth, not storage, is what limits Oyinca.** Files are already deleted once TikTok has them, so storage stays small. Each 250 MB video is read about 3–4 times on its way to TikTok, so a video costs roughly 0.9 GB of transfer. Vercel Blob charges $0.05/GB for transfer; Cloudflare R2 charges nothing.
- **The 1 GB storage limit is not the first thing that breaks.** On the current Hobby plan, Blob includes **10 GB of transfer and 2,000 upload operations a month**. Going over any limit **blocks Blob for 30 days**: no uploads and no publishing. At 250 MB per video that's roughly 11 videos a month.
- **Oyinca can't take 200–300 MB videos today, whatever the storage.** Videos are capped at **64 MB**, because TikTok publishing sends the file in one piece. Three steps also load the whole file into memory.
- **Recommendation: move video storage to Cloudflare R2.** Keep Vercel and Supabase as they are. Uploads go straight from the browser to R2 in resumable parts. Publishing streams the video to TikTok in 10–64 MB pieces.
  - At 1,000 active creators this costs about **$14 a month** on R2.
  - The same usage costs about **$730** on Vercel Blob and about **$950** on S3 or Supabase.
- **Migration is gentle.** Existing files are already deleted on publish, so old Blob files drain away on their own. No bulk copy is needed.

## 1. How it works today (audit)

| Step | What happens | File |
|---|---|---|
| Upload | The browser uploads directly to Vercel Blob with `upload()` (multipart above a threshold, with progress). It gets a token from `/api/media-upload-token`, which checks sign-in, brand access and the plan's storage limit through `/media/upload-policy`. | `components/media/UploadDropzone.tsx`, `app/api/media-upload-token/route.ts` |
| Register | The browser calls `/brands/:id/media/register` with the Blob URL. The server checks the stored metadata (`head`), that the path belongs to the brand, the type, the first 32 bytes, the 64 MB video cap and the storage quota. A rejected file is deleted. | `media/media.service.ts` (`register…`) |
| Size limits | Video **64 MB** (`MAX_VIDEO_ANALYSIS_BYTES`), images up to 500 MB, both also capped by the plan's remaining storage (Free 1 GB, Pro 25 GB, Creator 50 GB, Agency 100 GB). | `media/analysis-limits.ts`, `billing/plans.config.ts` |
| Optimisation | Downloads the **whole file into memory**, probes it, and only transcodes videos under 30 MB and 90 s (`passthrough` otherwise). A passthrough row reuses the original URL, so it isn't a second copy. | `media-optimization/*` |
| TikTok conversion | ffmpeg in the function, for files TikTok would reject (e.g. 16 fps). Whole file in memory and in `/tmp`. | `tiktok-video-convert.ts` |
| AI analysis | Gemini streams the file into memory (stops at 64 MB). Above 14 MB it uploads to the Gemini Files API, otherwise sends it inline. The Gemini call accepts Vercel Blob hostnames only. | `ai-layer/providers/gemini.provider.ts` |
| TikTok publishing | Videos: `FILE_UPLOAD`, **downloads the whole file into memory and sends it as one chunk** (`total_chunk_count: 1`). Photos: `PULL_FROM_URL` through Oyinca's verified media proxy, which reads from one fixed Blob store address. | `queue/publishing.service.ts`, `media/media-proxy.controller.ts` |
| Cleanup | Once every destination has published, the original and every optimised copy are deleted (`storedFileUrls`, `deleteStoredFiles`). Account deletion also deletes files. | `publishing.service.ts`, `media/stored-files.ts` |
| Hard-coded Blob | `nngbo9dlq90oakni.public.blob.vercel-storage.com` in the media proxy and publishing. The `*.public.blob.vercel-storage.com` check in Gemini and `next.config.ts`. `@vercel/blob` in `StorageService`, the upload route and the dropzone. | 6 places |

**Production today (6 Nov):**
- 223 media files have been uploaded. Their average video is 8.6 MB and the largest is 51 MB.
- 195 uploads (0.76 GB) in the last 30 days.
- Only 62 files still have stored copies (184 MB).
- Supabase is on the Free plan and Vercel on Hobby.

**What the audit found:**
1. **Hobby lockout (most urgent).** Blob limits on Hobby are 1 GB storage, 10 GB transfer, 2,000 advanced operations and 10,000 simple operations a month. Exceeding any of them blocks Blob for 30 days ([Vercel](https://vercel.com/docs/vercel-blob/usage-and-pricing)). Multipart uploads count one operation per part. Hobby is also meant for non-commercial use.
2. **Failed and never-used uploads are never deleted.** 33 failed files (136 MB) are held, 14 of which were never put in a post. The oldest is from 29 September.
3. **Files the browser uploaded but never registered are untracked.** This happens if the tab closes between upload and register. Nothing finds or deletes them.
4. **Large files are read in full several times.** Optimisation, analysis and publishing each download the whole file. With 250 MB videos that's about 750 MB of reads, plus previews in the approval queue.
5. **Every file is public**, behind an unguessable name. That's fine today, but private storage with short-lived links is better for customer videos.
6. **No duplicate copies for large videos.** Passthrough reuses the original. The 0.39 GB of "optimised" rows are the same files, not extra storage.

## 2. Storage providers compared

Prices were checked on 6 November 2026 from official pricing pages. Egress means downloads.

| | Vercel Blob (Pro, Dublin) | **Cloudflare R2** | Backblaze B2 | AWS S3 (Ireland) | Supabase Storage (Pro) |
|---|---|---|---|---|---|
| Storage | $0.023/GB-mo | **$0.015/GB-mo** (10 GB free) | $6.95/TB-mo (~$0.007/GB), 10 GB free | $0.023/GB-mo | 100 GB incl., then $0.0213/GB |
| Egress | $0.05/GB, plus $0.06/GB on cache misses | **$0** | Free up to 3× stored, then $0.01/GB; free through Cloudflare | $0.09/GB after 100 GB free | 250 GB incl., then $0.09/GB uncached ($0.03 cached) |
| Write operations | $5.00/M (each multipart part counts) | $4.50/M, 1 M free | Free | ~$5/M | Included |
| Read operations | $0.40/M | $0.36/M, 10 M free | Mostly free | ~$0.40/M | Included |
| Plan needed | Pro, $20/mo per seat (Hobby blocks at its limits) | None | None | None | Pro, $25/mo (Free caps files at 50 MB) |
| Largest file | 5 TB | 5 TB (multipart) | 10 TB | 5 TB | Pro: very large |
| Multipart / resumable | Multipart in SDK; no resume after a page reload | S3 multipart: parts can be retried, uploads resumed | S3-compatible multipart | S3 multipart | TUS resumable |
| Direct from browser | Yes (current setup) | Signed part URLs | Signed URLs | Signed URLs | Signed URLs / TUS |
| Fit with Vercel + Supabase | Already in place | S3 API, one new SDK; EU data location option | S3 API; free egress needs Cloudflare in front | S3 API | Same vendor as the database, but shares its egress quota and plan |

## 3. What has to change for 200–300 MB files, whichever provider

These five changes are needed even if Oyinca stays on Vercel Blob:

1. **Chunked TikTok upload.** Read the file in 10–64 MB ranges and send each to TikTok in order. Only the final chunk may be larger, up to 128 MB.
   - Never hold the whole file in memory.
   - Save progress (`publish_id`, next chunk), so a function stopped at its 300 s limit can continue. TikTok's upload address lasts an hour.
   - Duplicate protection already exists: the `publish_id` is saved before the upload starts.
   - Chunk rules: [TikTok media transfer guide](https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide), as quoted by [this summary](https://adaptlypost.com/blog/tiktok-api-chunk-size-64mb-limit).
2. **Raise the video cap from 64 MB to a plan setting.** Suggested: 1 GB on paid plans and 300 MB on Free. TikTok's API allows up to 4 GB and 10 minutes.
3. **Probe videos without downloading them.** Read the start and end of the file (where the video details sit) to get duration, frame rate and resolution. Above 30 MB the video is never transcoded anyway.
4. **Stream to Gemini.** Send the file to the Gemini Files API in pieces, without a full in-memory copy, and delete it right after analysis.
   - AI cost depends on video **length**, not file size, so a 250 MB clip costs no more than a 25 MB clip of the same length.
   - Optional: analyse at Gemini's low media resolution to cut tokens roughly 3×. Not verified here; check Google's current docs before relying on it.
5. **Converting very large files isn't feasible on Vercel.** One CPU and 300 s isn't enough to convert a 250 MB video (for example a 16 fps phone export). For those, say clearly why and how to export the video differently. A video service (Cloudflare Stream or Mux) could do it later if it's ever needed often.

## 4. Options

**Option A: stay on Vercel Blob and upgrade to Pro.** Lowest effort: the five changes in section 3, plus resumable uploads (the current SDK restarts after a reload). Cost grows with every view, at $0.05–0.11/GB.

**Option B: Cloudflare R2 (recommended).**
- **Private bucket in the EU region.** The browser gets signed links to upload each part (16 MB parts, 3 at a time, automatic retries). It remembers progress in the browser so an upload resumes after a dropped connection or a reload.
- **Register step:** checks the stored size, type, first bytes, quota and owner, as today.
- **Reading files:** the server reads with range requests and the browser plays previews from short-lived signed links. Downloads are free, so previews cost nothing.
- **Cleanup rules on the bucket:**
  - Abandoned multipart uploads are removed after 1 day.
  - A daily job removes unregistered uploads after 24 hours.

**Option C: Backblaze B2 behind Cloudflare.** The cheapest storage, and downloads are free through Cloudflare. But it needs a Cloudflare-proxied custom domain and two vendors. Storage is a small part of the bill here, so it saves little over R2 for more moving parts.

**Option D: a managed video service (Cloudflare Stream or Mux).** Gives resumable uploads, conversion and playback. But it charges per minute stored and watched, and TikTok does its own processing. Overkill now; worth considering only if Oyinca starts converting videos.

## 5. Cost model

**Assumptions:**
- **Activity:** an *active creator* uploads 12 videos a month (3 a week) at an average of 250 MB, so 3 GB of uploads each.
- **How long files are kept:**
  - Files are deleted when published (as today).
  - 90% are published about 7 days after upload.
  - 10% are never published and are deleted after 30 days. This is the proposed new rule.
  - So each creator keeps about **0.93 GB stored on average**.
- **Reads per video:** about 3.5× its size, so **10.5 GB of transfer per creator a month**:
  - 1× AI analysis
  - 1× TikTok publishing
  - about 1.5× preview playback
  - none for probing, once section 3 is done
- **Not included:** Vercel and Supabase plan fees that Oyinca pays anyway.

| Active creators | Uploads / month | Stored (avg) | Transfer / month | **R2** | B2 (direct) | Vercel Blob Pro | S3 (Ireland) | Supabase Pro |
|---|---|---|---|---|---|---|---|---|
| 100 | 300 GB | 93 GB | 1.05 TB | **~$1** | ~$8 | ~$73 (+$20 seat) | ~$88 | ~$97 |
| 500 | 1.5 TB | 465 GB | 5.3 TB | **~$7** | ~$42 | ~$364 | ~$474 | ~$483 |
| 1,000 | 3 TB | 930 GB | 10.5 TB | **~$14** | ~$84 | ~$728 | ~$955 | ~$965 |
| 5,000 | 15 TB | 4.65 TB | 52.5 TB | **~$70** | ~$418 | ~$3,640 | ~$4,600 | ~$4,820 |

How the main figures were worked out:
- **R2:** (storage − 10 GB) × $0.015. Write and read operations stay inside the free tier until roughly 4,500 creators (about 18 writes per 250 MB upload in 16 MB parts).
- **Vercel Blob:** storage × $0.023, plus transfer × $0.05, plus one cache miss per video × $0.06 (Dublin rates).
- **S3:** $0.09/GB egress for the first 10 TB, $0.085/GB after that.
- **Supabase:** $25, plus egress over 250 GB × $0.09.

**Other costs that don't change with the provider:**
- **AI analysis:** a few tenths of a cent per video, depending on length.
- **Vercel function time:** moving data is mostly waiting on the network, which isn't charged as active CPU.
- **Vercel Pro:** worth moving to before charging customers anyway.

**Sensitivity:**
- If creators upload twice as much, every column doubles. R2 stays the cheapest by 6–50×.
- If previews are watched more, only egress-billed providers get more expensive.

## 6. Recommendation

**Option B, Cloudflare R2**, because:
- it removes the cost that grows with use (downloads) instead of just buying more storage;
- it uses the standard S3 interface, so moving to another provider later is a configuration change;
- it keeps the current upload model (direct from the browser, then register) and adds resumable uploads;
- it needs no new servers or queues.

## 7. Migration from Vercel Blob

- **No bulk copy.** New uploads go to R2; existing files stay on Blob and are deleted as their posts publish. Any reader works with both:
  - each file records where it's stored and its key;
  - old rows keep their Blob URL and are read through the Blob adapter.
- **Scheduled posts and the media library keep working** throughout: nothing that already exists changes location.
- **After 30 days:** copy any remaining scheduled or failed files to R2 with a one-off script, then remove the Blob token.
  - Exception: the TikTok verification file stays where TikTok expects it, or moves to a page on oyinca.com.
- **Roll out behind a switch** (`STORAGE_PROVIDER` per brand). Start with Oyinca's own brand, then everyone.

## 8. Implementation phases

| Phase | Work | Changes for users | Size |
|---|---|---|---|
| 0 (now) | Delete failed and never-used uploads after 30 days (with a warning in the app at 21 days). Daily check on Blob usage against Hobby limits. Keep the 64 MB cap until phase 3. | Fewer surprise lockouts | Small |
| 1 | Storage interface (create upload, sign part, finish, check, read range, signed link, delete). A Blob adapter wrapping today's code. Database columns for provider and key. Remove the 6 hard-coded Blob addresses. | None | Medium |
| 2 | R2 adapter and bucket (EU, private, upload rules, cleanup rules). A resumable uploader (parts, retries, resume after reload, progress). Daily cleanup of unregistered uploads. Switch on for Oyinca's brand. | Uploads survive bad connections | Medium |
| 3 | Large-file pipeline: chunked TikTok upload that can continue where it stopped, probing without a full download, streamed Gemini upload, plan-based video cap (raise to 300 MB / 1 GB), clear message when a video can't be converted. | 200–300 MB videos work | Medium–large |
| 4 | R2 for everyone. Copy the last Blob files after 30 days. Remove `@vercel/blob` except the verification file. | None | Small |

Each phase ships with tests and is released separately. Phases 1–2 change nothing for users until the switch is on.

## 9. Risks and how to handle them

| Risk | Mitigation |
|---|---|
| TikTok upload is slow and a function hits 300 s | Save progress per chunk and continue in the next run (the upload address lasts 1 h). The existing check on `publish_id` prevents duplicate posts. |
| Mobile connections drop mid-upload | Resumable parts, remembered in the browser. Abandoned uploads are removed automatically after a day. |
| Abuse (huge or endless uploads) | Size and quota checked before the upload is allowed and again when registering. The number of parts is capped. Upload starts are rate limited per user. Plan storage limits stay. |
| Signed links leaking | Private bucket. Upload links last 15 minutes and preview links an hour, each limited to one file. |
| Upload rules set up wrong on the bucket | Allow only oyinca.com and the specific headers needed. Test the bucket configuration before switching it on. |
| Two providers in use during migration | One storage interface, and every file records its provider. The switch can be flipped back at any time. |
| Gemini Files API limits at scale | Delete each file right after analysis, and analyse once per upload (already the case). |
| Vercel Hobby limits (and its non-commercial terms) | Move to Pro before charging customers, independent of this work. |
| Data location | R2 bucket in the EU region, the same as Supabase and the functions. |

Sources:
- [Vercel Blob pricing and limits](https://vercel.com/docs/vercel-blob/usage-and-pricing)
- [Vercel Dublin pricing](https://vercel.com/docs/pricing/regional-pricing/dub1)
- [Vercel function limits](https://vercel.com/docs/functions/limitations)
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [Backblaze B2 pricing](https://www.backblaze.com/cloud-storage/pricing)
- [Supabase pricing](https://supabase.com/pricing)
- [AWS S3 pricing overview](https://upstash.com/blog/aws-s3-pricing-explained-2026)
- [TikTok media transfer guide](https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide), via [this summary](https://adaptlypost.com/blog/tiktok-api-chunk-size-64mb-limit)
