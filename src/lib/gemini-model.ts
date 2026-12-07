import type { GoogleGenAI } from "@google/genai";

const MODEL_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const FAST_PRIMARY_MODEL = "gemini-3.5-flash-lite";

const EXCLUDED_ENDPOINT_RE =
  /(embedding|imagen|veo|tts|live|audio|image|robotics|computer-use|deep-research|aqa)/i;

interface CachedModelList {
  models: string[];
  fetchedAt: number;
}

let cachedModelList: CachedModelList | null = null;

export function invalidateGeminiModelCache(): void {
  cachedModelList = null;
}

function getModelTier(modelId: string): number {
  const lower = modelId.toLowerCase();
  if (lower.includes("flash-lite")) return 0;
  if (lower.includes("flash")) return 1;
  if (lower.includes("hydrogen")) return 2;
  return 3;
}

function parseModelVersion(modelId: string): number {
  const match = modelId.toLowerCase().match(/gemini-(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  const num = Number.parseFloat(match[1]);
  return Number.isFinite(num) ? num : 0;
}

function isPreviewOrExperimental(modelId: string): boolean {
  return /-(preview|exp|experimental|001|002)\b/i.test(modelId);
}

function compareCandidateModels(a: string, b: string): number {
  const tierDiff = getModelTier(a) - getModelTier(b);
  if (tierDiff !== 0) return tierDiff;

  const versionDiff = parseModelVersion(b) - parseModelVersion(a);
  if (versionDiff !== 0) return versionDiff;

  const previewDiff =
    Number(isPreviewOrExperimental(a)) - Number(isPreviewOrExperimental(b));
  if (previewDiff !== 0) return previewDiff;

  // Prefer newer date/lexicographically higher revision if same tier & version
  return b.localeCompare(a);
}

/**
 * Dynamically discovers all active Gemini generateContent models via `ai.models.list()`,
 * filters out non-JSON/non-vision specialized endpoints, and ranks them by tier & version.
 * Results are cached in memory for 1 hour (bypassable on 404 errors).
 */
export async function getOrderedGeminiCandidateModels(
  ai: GoogleGenAI,
  options?: { bypassCache?: boolean }
): Promise<string[]> {
  const now = Date.now();
  if (
    !options?.bypassCache &&
    cachedModelList &&
    cachedModelList.models.length > 0 &&
    now - cachedModelList.fetchedAt < MODEL_CACHE_TTL_MS
  ) {
    return cachedModelList.models;
  }

  const pager = await ai.models.list();
  const discovered = new Set<string>();

  for await (const model of pager) {
    const rawName = (model?.name || "").trim();
    if (!rawName) continue;

    const actions = Array.isArray(model?.supportedActions)
      ? model.supportedActions
      : [];
    if (actions.length > 0 && !actions.includes("generateContent")) {
      continue;
    }

    const stripped = rawName.replace(/^models\//i, "").trim();
    if (!stripped.toLowerCase().startsWith("gemini-")) continue;
    if (EXCLUDED_ENDPOINT_RE.test(stripped)) continue;

    discovered.add(stripped);
  }

  const ordered = Array.from(discovered).sort(compareCandidateModels);
  if (ordered.length > 0) {
    cachedModelList = {
      models: ordered,
      fetchedAt: now,
    };
  }
  return ordered;
}

export type AutoModelGenerateParams = Omit<
  Parameters<GoogleGenAI["models"]["generateContent"]>[0],
  "model"
>;

function stripDeprecatedSamplingParams(
  params: AutoModelGenerateParams
): AutoModelGenerateParams {
  if (!params.config || typeof params.config !== "object") {
    return params;
  }
  const cleanConfig = { ...params.config } as Record<string, unknown>;
  delete cleanConfig.temperature;
  delete cleanConfig.topP;
  delete cleanConfig.topK;
  return {
    ...params,
    config: cleanConfig as AutoModelGenerateParams["config"],
  };
}

function isNotFoundModelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || "");
  return /404|NOT_FOUND|is not found|not supported for generateContent|deprecated/i.test(
    msg
  );
}

function isRetryableModelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || "");
  return (
    isNotFoundModelError(err) ||
    /429|503|500|RESOURCE_EXHAUSTED|UNAVAILABLE|rate limit|quota|high demand|timeout|aborted/i.test(
      msg
    )
  );
}

/**
 * Calls `ai.models.generateContent` by dynamically iterating through active discovered models
 * from `getOrderedGeminiCandidateModels(ai)`. Automatically retries the next model on 404/429/503,
 * and bypasses/refreshes the 1-hour model cache once if a 404 is encountered.
 */
export async function generateContentWithAutoModel(
  ai: GoogleGenAI,
  params: AutoModelGenerateParams,
  options?: { timeoutMs?: number }
) {
  const sanitizedParams = stripDeprecatedSamplingParams(params);
  const tried = new Set<string>();
  let lastError: unknown = null;

  const runCandidates = async (candidates: string[]) => {
    let sawNotFound = false;

    for (const modelName of candidates) {
      if (tried.has(modelName)) continue;
      tried.add(modelName);

      try {
        if (options?.timeoutMs && options.timeoutMs > 0) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), options.timeoutMs);
          try {
            const timeoutPromise = new Promise<never>((_, reject) => {
              controller.signal.addEventListener(
                "abort",
                () =>
                  reject(
                    new Error(
                      `Gemini request timeout after ${options.timeoutMs}ms (${modelName})`
                    )
                  ),
                { once: true }
              );
            });
            const response = await Promise.race([
              ai.models.generateContent({
                ...sanitizedParams,
                model: modelName,
                config: {
                  ...(sanitizedParams.config || {}),
                  abortSignal: controller.signal,
                },
              }),
              timeoutPromise,
            ]);
            return response;
          } finally {
            clearTimeout(timer);
          }
        }

        return await ai.models.generateContent({
          ...sanitizedParams,
          model: modelName,
        });
      } catch (err) {
        lastError = err;
        if (isNotFoundModelError(err)) {
          sawNotFound = true;
          invalidateGeminiModelCache();
        }
        if (isRetryableModelError(err)) {
          continue;
        }
        throw err;
      }
    }

    return { sawNotFound };
  };

  const now = Date.now();
  const hasWarmCache =
    cachedModelList &&
    cachedModelList.models.length > 0 &&
    now - cachedModelList.fetchedAt < MODEL_CACHE_TTL_MS;

  // On cold starts, try the fast known-good primary model directly without
  // paying for an extra `ai.models.list()` round-trip. Only fall back to
  // dynamic `ai.models.list()` discovery if the primary model fails/404s.
  if (!hasWarmCache) {
    const fastAttempt = await runCandidates([FAST_PRIMARY_MODEL]);
    if (fastAttempt && !("sawNotFound" in fastAttempt)) {
      return fastAttempt;
    }
  }

  const initialCandidates = await getOrderedGeminiCandidateModels(ai, {
    bypassCache: !hasWarmCache,
  });
  if (initialCandidates.length === 0) {
    throw (
      lastError ||
      new Error(
        "No active Gemini generateContent models discovered via ai.models.list()."
      )
    );
  }

  const firstAttempt = await runCandidates(initialCandidates);
  if (firstAttempt && !("sawNotFound" in firstAttempt)) {
    return firstAttempt;
  }

  if (firstAttempt && "sawNotFound" in firstAttempt && firstAttempt.sawNotFound) {
    const refreshedCandidates = await getOrderedGeminiCandidateModels(ai, {
      bypassCache: true,
    });
    const secondAttempt = await runCandidates(refreshedCandidates);
    if (secondAttempt && !("sawNotFound" in secondAttempt)) {
      return secondAttempt;
    }
  }

  throw (
    lastError ||
    new Error("All active Gemini models failed to complete generateContent.")
  );
}
