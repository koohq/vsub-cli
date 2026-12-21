import {
  createOpenAICompatibleTranscriber,
  type OpenAICompatibleDeps,
  type OpenAICompatibleSttProfile,
} from "./openai-compatible.js";
import type { Transcriber, TranscriberLimits } from "./transcriber.js";

export const DEFAULT_OPENROUTER_STT_MODEL = "microsoft/mai-transcribe-2.5";
// MAI-Transcribe 2.5 merged two speakers for about the first 100 seconds of each
// five-minute chunk in our test. Scribe v3 kept them distinct like Scribe v2 and costs less.
export const DEFAULT_OPENROUTER_DIARIZE_STT_MODEL = "elevenlabs/scribe-v3";

export const OPENROUTER_LIMITS: TranscriberLimits = {
  maxFileBytes: 24 * 1000 * 1000, // multipart upload limit is 25 MB
  segmentSeconds: 300,
  maxChunkSeconds: 300, // one request times out after 60 s on the provider side
};

export const OPENROUTER_STT_PROFILE: OpenAICompatibleSttProfile = {
  logLabel: "OpenRouter API",
  baseUrl: "https://openrouter.ai/api/v1",
  defaultModel: DEFAULT_OPENROUTER_STT_MODEL,
  limits: OPENROUTER_LIMITS,
  promptField: "none",
  maxConcurrentRequests: 1,
  requestTimeoutMs: 120_000,
};

// These models return word speakers with vsub's multipart diarize=true request.
// Keep MAI variants out until verified: unsupported models fail transcription with HTTP 400.
export function supportsOpenRouterDiarize(model: string): boolean {
  const normalizedModel = model.trim().toLowerCase();
  return (
    normalizedModel.startsWith("elevenlabs/scribe") ||
    normalizedModel === "microsoft/mai-transcribe-2.5"
  );
}

export function createOpenRouterTranscriber(
  apiKey: string,
  deps?: OpenAICompatibleDeps,
): Transcriber {
  return createOpenAICompatibleTranscriber(OPENROUTER_STT_PROFILE, apiKey, deps);
}
