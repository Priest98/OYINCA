import { Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { GoogleGenAI } from '@google/genai';
import {
  AiChatMessage,
  AiCompletionOptions,
  AiCompletionResult,
  AiProviderAdapter,
  AiProviderRequestError,
} from '../interfaces/ai-provider.interface';
import { withRequestDeadline } from '../util/request-deadline';
import { INLINE_MEDIA_BYTES, MAX_VIDEO_ANALYSIS_BYTES, MAX_LARGE_VIDEO_BYTES } from '../../media/analysis-limits';
import { isBlobUrl } from '../../storage/blob-hosts';
import { isR2FileUrl } from '../../storage/r2-urls';
import { directReadUrl } from '../../storage/r2-provider';

// Overridable without a code change (e.g. GEMINI_MODEL=gemini-flash-lite-latest
// for lower cost) once the chosen model is verified against this API key.
const MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-flash-latest';

// Current Flash models "think" before answering, and thinking tokens count
// against maxOutputTokens. A small cap (e.g. 450 for a video description)
// can be consumed entirely by thinking, leaving an empty answer with
// finishReason MAX_TOKENS. The floor only removes that failure mode: output
// is still trimmed by callers, and billing follows tokens actually used.
// Alternate model tried only when the primary is overloaded (503), rate
// limited, or unavailable to this key (404). Production on 2026-10-14 saw
// gemini-flash-latest return 503 "high demand" for every video. Set
// GEMINI_FALLBACK_MODEL to an empty string to disable the alternate.
const FALLBACK_MODEL = (process.env.GEMINI_FALLBACK_MODEL ?? 'gemini-flash-lite-latest').trim();
/** Total generateContent calls per request across models (bounded spend). */
const MAX_CALLS = 3;
/** Share of the remaining budget one attempt may use while a retry is still possible. */
const ATTEMPT_SHARE = 0.55;
/** Video analysis normally finishes in 5-8s; never cap an attempt below this. */
const ATTEMPT_FLOOR_MS = 12_000;
/** Retries only for these; quota, auth and invalid input fail immediately. */
function isRetryableGeminiError(error: AiProviderRequestError): boolean {
  const status = error.details.httpStatus;
  const code = error.details.code || '';
  if (/quota|billing/i.test(error.message) && !/per.?minute/i.test(error.message)) return false;
  return status === 503 || status === 500 || status === 502 || status === 504 || status === 429
    || code === 'UNAVAILABLE' || code === 'INTERNAL' || /empty_max_tokens/.test(code)
    || error.details.timeout === true;
}
/** Gemini refused an upload because a file with that name already exists (possibly in another key's project). */
function isNameTaken(error: any): boolean {
  const status = typeof error?.status === 'number' ? error.status : (error instanceof AiProviderRequestError ? error.details.httpStatus : undefined);
  return status === 409 || /ALREADY_EXISTS|already exists/i.test(String(error?.message || ''));
}
function backoffMs(callIndex: number): number {
  return Math.round(600 * 2 ** callIndex + Math.random() * 400);
}

const configuredFloor = Number(process.env.GEMINI_MIN_OUTPUT_TOKENS || 2048);
const MIN_OUTPUT_TOKENS = Number.isFinite(configuredFloor) ? Math.max(256, Math.min(8192, Math.floor(configuredFloor))) : 2048;

/**
 * Gemini adapter. Multi-key: ApiKeyManagerService discovers GEMINI_API_KEY,
 * GEMINI_API_KEY_2..GEMINI_API_KEY_10 (or a comma-separated GEMINI_API_KEYS),
 * round-robins across them, and on failure the gateway moves to the next key;
 * a key that hits its daily quota is benched until it resets. Each call uses
 * one key for everything (uploaded video files belong to that key's project).
 * Keys only add quota when they come from different Google Cloud projects.
 *
 * Handles both text-only completions and vision calls (an `image_url`
 * content part gets downloaded and converted to Gemini's inlineData
 * base64 shape, since that's the only image input format its SDK accepts
 * — this mirrors exactly what the original AiService.analyzeImage did).
 */
@Injectable()
export class GeminiProvider implements AiProviderAdapter {
  readonly name = 'gemini';
  readonly model = MODEL;
  readonly supportsMultipleKeys = true;
  readonly supportsGrounding = true;
  private readonly logger = new Logger(GeminiProvider.name);
  private readonly clients = new Map<string, GoogleGenAI>();
  /** The key behind each client, for the resumable (streamed) Files API upload. */
  private readonly clientKeys = new WeakMap<GoogleGenAI, string>();
  /** Test seam: when set, used for every call instead of a per-key client. */
  client?: GoogleGenAI;

  /** One client per key, reused across calls on a warm instance. */
  private clientFor(apiKey: string): GoogleGenAI {
    let client = this.clients.get(apiKey);
    if (!client) {
      client = new GoogleGenAI({ apiKey });
      this.clients.set(apiKey, client);
      this.clientKeys.set(client, apiKey);
    }
    return client;
  }

  isConfigured(): boolean {
    const usable = (v?: string) => !!v && v !== 'placeholder';
    if (usable(process.env.GEMINI_API_KEY) || usable(process.env.GEMINI_API_KEYS)) return true;
    for (let i = 2; i <= 10; i++) if (usable(process.env[`GEMINI_API_KEY_${i}`])) return true;
    return false;
  }

  async complete(messages: AiChatMessage[], options: AiCompletionOptions, apiKey?: string): Promise<AiCompletionResult> {
    const key = apiKey || process.env.GEMINI_API_KEY;
    if (!this.client && !key) throw new Error('Gemini call made without an API key.');
    const client = this.client ?? this.clientFor(key as string);
    return withRequestDeadline(options.timeoutMs, options.signal, async (signal) => {
      // Media is downloaded and encoded (or uploaded) once, then reused across attempts.
      const uploadedFiles: string[] = [];
      let succeeded = false;
      try {
      const contents = await this.toGeminiContents(client, messages, signal, uploadedFiles);
      const deadline = Date.now() + options.timeoutMs;
      const models = FALLBACK_MODEL && FALLBACK_MODEL !== MODEL ? [MODEL, FALLBACK_MODEL] : [MODEL];
      const unavailableModels = new Set<string>();
      let lastError: AiProviderRequestError | undefined;
      for (let call = 0; call < MAX_CALLS; call++) {
        signal.throwIfAborted();
        // Primary first; after a retryable failure alternate between models.
        const candidates = models.filter((m) => !unavailableModels.has(m));
        if (!candidates.length) break;
        const model = candidates[call % candidates.length];
        const remaining = deadline - Date.now();
        if (call > 0 && remaining < 4_000) break;
        // A hung call must not spend the whole budget: while another
        // attempt is still possible, cap this one so the alternate model
        // gets a real chance (production 15 Oct: two 28s timeouts in a row
        // on the primary, the fallback never ran).
        const anotherAttemptPossible = call < MAX_CALLS - 1;
        const attemptBudget = anotherAttemptPossible ? Math.max(ATTEMPT_FLOOR_MS, Math.floor(remaining * ATTEMPT_SHARE)) : remaining;
        try {
          const result = await this.generateOnce(client, model, contents, options.maxTokens, Math.max(1_000, Math.min(remaining, attemptBudget)), signal, options.grounded === true);
          succeeded = true;
          return result;
        } catch (error: any) {
          if (!(error instanceof AiProviderRequestError)) throw error;
          lastError = error;
          if (error.details.httpStatus === 404) {
            unavailableModels.add(model);
            this.logger.warn(`Gemini model ${model} is not available to this key; ${model === MODEL ? 'trying the alternate model' : 'skipping the alternate model'}.`);
            continue;
          }
          if (!isRetryableGeminiError(error) || call === MAX_CALLS - 1) throw error;
          this.logger.warn(`Gemini ${model} failed (${error.details.httpStatus ?? error.details.code ?? 'error'}); retrying with backoff.`);
          await new Promise<void>((resolve, reject) => {
            const t = setTimeout(resolve, backoffMs(call));
            signal.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true });
          });
        }
      }
      throw lastError ?? new AiProviderRequestError('Gemini request failed.', {});
      } finally {
        // After a success the uploaded copy is no longer needed. After a
        // failure it is kept (Gemini deletes it after 48 hours) so the next
        // retry reuses it instead of uploading and waiting all over again.
        if (succeeded) for (const name of uploadedFiles) void client.files.delete({ name }).catch(() => {});
      }
    });
  }

  /**
   * Videos above the inline size go through Gemini's Files API. The file's
   * name is derived from the source URL, so a retry (even in another function
   * invocation) finds the copy an earlier attempt uploaded, reuses it if
   * Gemini has processed it, and waits on it if Gemini is still processing.
   */
  private async uploadVideoFile(client: GoogleGenAI, sourceUrl: string, data: Buffer | null, mimeType: string, signal: AbortSignal, uploadedFiles: string[], streamed?: { size: number }): Promise<{ fileUri: string; mimeType: string }> {
    // An uploaded file belongs to the key (Google Cloud project) that
    // uploaded it, but Gemini file names must be unique across projects. When
    // the gateway fails over to the next key, a name derived from the URL
    // alone pointed at a copy the new key cannot see, and uploading under that
    // name was rejected with 409 ALREADY_EXISTS. That error was not retried,
    // so the same videos failed on every attempt (production, Dec 2026). The
    // key is now part of the name, so each key reuses only its own copy.
    const apiKey = this.clientKeys.get(client);
    const hash = createHash('sha256').update(`${apiKey ?? ''}\n${sourceUrl}`).digest('hex');
    let name = `files/oy-${hash.slice(0, 32)}`;
    uploadedFiles.push(name);
    const lookupName = (target: string) => client.files.get({ name: target, config: { abortSignal: signal } }).catch(() => null);
    const lookup = () => lookupName(name);
    const upload = async (target: string) => {
      if (streamed || !data) {
        if (!apiKey || !streamed) throw new AiProviderRequestError('This video is too large to analyse right now.', { httpStatus: 413, code: 'VIDEO_TOO_LARGE' });
        await this.streamUploadToGemini(apiKey, sourceUrl, streamed.size, target, mimeType, signal);
        const uploaded = await lookupName(target);
        if (!uploaded) throw new Error('Gemini did not return the uploaded file.');
        return uploaded;
      }
      return client.files.upload({
        file: new Blob([new Uint8Array(data)], { type: mimeType }),
        config: { name: target, mimeType, abortSignal: signal },
      });
    };
    let file = await lookup();
    if (file?.state === 'FAILED') {
      await client.files.delete({ name }).catch(() => {});
      file = null;
    }
    if (!file) {
      try {
        file = await upload(name);
      } catch (error: any) {
        signal.throwIfAborted();
        // Another run may have uploaded the same video a moment ago.
        file = await lookup();
        if (!file && isNameTaken(error)) {
          // The name is held by a copy this key cannot read (an older
          // URL-only name, or a lookup that failed). Upload under a
          // one-off name instead of failing the video.
          name = `files/oy-${hash.slice(0, 28)}-${randomBytes(4).toString('hex')}`;
          uploadedFiles.push(name);
          try {
            file = await upload(name);
          } catch (retryError: any) {
            signal.throwIfAborted();
            error = retryError;
            file = null;
          }
        }
        if (!file) {
          const status = typeof error?.status === 'number' ? error.status : (error instanceof AiProviderRequestError ? error.details.httpStatus : undefined);
          throw new AiProviderRequestError(`Gemini file upload failed: ${String(error?.message || '').slice(0, 300)}`, { httpStatus: status ?? 503, code: 'FILE_UPLOAD_FAILED' });
        }
      }
    }
    while (file.state === 'PROCESSING') {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, 1_500);
        signal.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true });
      });
      file = await client.files.get({ name, config: { abortSignal: signal } });
    }
    if (file.state !== 'ACTIVE' || !file.uri) {
      throw new Error(`Gemini could not process this video (${file.error?.message || file.state || 'unknown state'}).`);
    }
    return { fileUri: file.uri, mimeType: file.mimeType || mimeType };
  }

  /**
   * Sends a large video to the Gemini Files API with the resumable upload
   * protocol, reading the source with Range requests and sending 32 MiB at a
   * time (a multiple of the protocol's 8 MiB granule), so the whole file is
   * never held in memory.
   */
  private async streamUploadToGemini(apiKey: string, sourceUrl: string, size: number, name: string, mimeType: string, signal: AbortSignal): Promise<void> {
    const base = 'https://generativelanguage.googleapis.com/upload/v1beta/files';
    const start = await fetch(base, {
      method: 'POST',
      signal,
      headers: {
        'x-goog-api-key': apiKey,
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(size),
        'X-Goog-Upload-Header-Content-Type': mimeType,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ file: { name, mimeType } }),
    });
    const uploadUrl = start.headers.get('x-goog-upload-url');
    if (!start.ok || !uploadUrl) throw new AiProviderRequestError(`Gemini file upload failed to start (${start.status}).`, { httpStatus: start.status, code: 'FILE_UPLOAD_FAILED' });
    const CHUNK = 32 * 1024 * 1024;
    for (let offset = 0; offset < size; offset += CHUNK) {
      const end = Math.min(offset + CHUNK, size) - 1;
      const part = await fetch(sourceUrl, { headers: { Range: `bytes=${offset}-${end}` }, signal, redirect: 'error' });
      if (part.status !== 206) throw new Error('Video could not be loaded for analysis.');
      const body = Buffer.from(await part.arrayBuffer());
      const last = end === size - 1;
      const put = await fetch(uploadUrl, {
        method: 'POST',
        signal,
        headers: {
          'Content-Length': String(body.byteLength),
          'X-Goog-Upload-Offset': String(offset),
          'X-Goog-Upload-Command': last ? 'upload, finalize' : 'upload',
        },
        body,
      });
      if (!put.ok) throw new AiProviderRequestError(`Gemini file upload failed (${put.status}).`, { httpStatus: put.status, code: 'FILE_UPLOAD_FAILED' });
      await put.body?.cancel().catch(() => {});
    }
  }

  private async generateOnce(client: GoogleGenAI, model: string, contents: any, maxTokens: number, timeoutMs: number, signal: AbortSignal, grounded = false): Promise<AiCompletionResult> {
    let response;
    try {
      response = await client.models.generateContent({ model, contents, config: {
        maxOutputTokens: Math.max(maxTokens, MIN_OUTPUT_TOKENS),
        abortSignal: signal,
        ...(grounded ? { tools: [{ googleSearch: {} }] } : {}),
        httpOptions: { timeout: timeoutMs, retryOptions: { attempts: 1 } },
      } });
    } catch (error: any) {
      // Preserve the HTTP status and API status code so the gateway can
      // tell an invalid key from quota, rate limiting, or an unknown model.
      const status = typeof error?.status === 'number' ? error.status : undefined;
      let code: string | undefined;
      try { code = JSON.parse(String(error?.message ?? '').replace(/^[^{]*/, ''))?.error?.status; } catch { /* not JSON */ }
      throw new AiProviderRequestError(String(error?.message || 'Gemini request failed.').slice(0, 500), {
        httpStatus: status,
        code,
        type: error?.name,
        timeout: error?.name === 'AbortError' || /timed? ?out|aborted/i.test(String(error?.message)),
      });
    }

    const text = response.text?.trim();
    if (!text) {
      const candidate = response.candidates?.[0];
      const finishReason = candidate?.finishReason ?? 'unknown';
      const blockReason = response.promptFeedback?.blockReason;
      throw new AiProviderRequestError(
        `Gemini returned an empty response (finishReason: ${finishReason}${blockReason ? `, blockReason: ${blockReason}` : ''}).`,
        { code: `empty_${String(blockReason || finishReason).toLowerCase()}` },
      );
    }
    const tokensUsed = typeof response.usageMetadata?.totalTokenCount === 'number'
      ? response.usageMetadata.totalTokenCount
      : undefined;
    const usage = response.usageMetadata;
    const num = (v: unknown) => (typeof v === 'number' ? v : 0);
    const inputTokens = usage ? num(usage.promptTokenCount) : undefined;
    const outputTokens = usage ? num(usage.candidatesTokenCount) + num((usage as { thoughtsTokenCount?: number }).thoughtsTokenCount) : undefined;
    const meta = grounded ? response.candidates?.[0]?.groundingMetadata : undefined;
    const sources = (meta?.groundingChunks ?? []).map((c: any) => ({ uri: String(c?.web?.uri ?? ''), title: String(c?.web?.title ?? '') })).filter((c: { uri: string }) => c.uri);
    const searchQueries = (meta?.webSearchQueries ?? []).map(String);
    return { text, raw: response, tokensUsed, inputTokens, outputTokens, model, ...(grounded ? { sources, searchQueries } : {}) };
  }

  /**
   * Converts the provider-agnostic message array into Gemini's
   * `contents` shape. Only the last user message's content is used —
   * matches the original single-turn caption/vision calls this adapter
   * replaces (no multi-turn conversations exist in this app yet).
   */
  private async toGeminiContents(client: GoogleGenAI, messages: AiChatMessage[], signal: AbortSignal, uploadedFiles: string[] = []) {
    const last = messages[messages.length - 1];
    if (!last) throw new Error('Gemini call made with no messages.');

    if (typeof last.content === 'string') {
      return last.content;
    }

    const parts: any[] = [];
    for (const part of last.content) {
      if (part.type === 'text') {
        parts.push({ text: part.text });
      } else if (part.type === 'video_url') {
        const url = new URL(part.video_url.url);
        if (!isBlobUrl(url.href) && !isR2FileUrl(url.href)) {
          throw new Error('Video analysis requires a registered media asset.');
        }
        // Videos above 64 MB are streamed to the Files API from range
        // reads, so a large file is never held whole in memory. The size comes
        // from a 1-byte range request; everything up to 64 MB keeps the
        // buffered path below, unchanged.
        const readUrl = await directReadUrl(url.href);
        const probe = await fetch(readUrl, { headers: { Range: 'bytes=0-0' }, redirect: 'error', signal }).catch(() => null);
        await probe?.body?.cancel().catch(() => {});
        const total = probe?.status === 206 ? Number(/\/(\d+)\s*$/.exec(probe.headers.get('content-range') || '')?.[1] || 0) : 0;
        if (total > MAX_VIDEO_ANALYSIS_BYTES) {
          if (total > MAX_LARGE_VIDEO_BYTES) throw new Error('Video is too large to analyse.');
          parts.push({ fileData: await this.uploadVideoFile(client, part.video_url.url, null, part.video_url.mimeType, signal, uploadedFiles, { size: total }) });
          continue;
        }
        const response = await fetch(readUrl, { redirect: 'error', signal });
        if (!response.ok || !response.body) throw new Error('Video could not be loaded for analysis.');
        const reader = response.body.getReader();
        const chunks: Buffer[] = [];
        let bytes = 0;
        try {
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            bytes += chunk.value.length;
            if (bytes > MAX_VIDEO_ANALYSIS_BYTES) throw new Error('Video exceeds the 64 MB limit.');
            chunks.push(Buffer.from(chunk.value));
          }
        } finally {
          void reader.cancel().catch(() => {});
        }
        const video = Buffer.concat(chunks);
        if (video.byteLength > INLINE_MEDIA_BYTES) {
          parts.push({ fileData: await this.uploadVideoFile(client, part.video_url.url, video, part.video_url.mimeType, signal, uploadedFiles) });
        } else {
          parts.push({ inlineData: { mimeType: part.video_url.mimeType, data: video.toString('base64') } });
        }
      } else if (part.type === 'image_url') {
        const imageRes = await fetch(part.image_url.url, { signal, redirect: 'error' });
        if (!imageRes.ok) throw new Error(`Could not download image for Gemini vision call (${imageRes.status}).`);
        const mimeType = imageRes.headers.get('content-type') || 'image/jpeg';
        if (!imageRes.body) throw new Error('Image body is unavailable.');
        const reader = imageRes.body.getReader();
        const chunks: Buffer[] = [];
        let bytes = 0;
        try {
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            bytes += chunk.value.length;
            if (bytes > INLINE_MEDIA_BYTES) throw new Error('Image exceeds the inline analysis limit of 14 MiB.');
            chunks.push(Buffer.from(chunk.value));
          }
        } finally { void reader.cancel().catch(() => {}); }
        const base64 = Buffer.concat(chunks).toString('base64');
        parts.push({ inlineData: { mimeType, data: base64 } });
      }
    }
    return [{ role: 'user', parts }];
  }
}
