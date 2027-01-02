export const AUTO_TUNE_MODES = ['off', 'continuous', 'auto-tune'];

export const AUTO_TUNE_PREFS_STORAGE_KEY = 'image-agent-studio:auto-tune-prefs:v1';

export const AUTO_TUNE_FOCUS_TAGS = [
  'clarity',
  'composition',
  'hands',
  'text',
  'lighting',
  'color'
];

export const AUTO_TUNE_ALLOWED_QUALITIES = ['low', 'medium', 'high'];

export const AUTO_TUNE_STRATEGIES = ['reroll', 'image-edit', 'keep-best'];

export const AUTO_TUNE_CANDIDATE_COUNTS = [1, 2, 4];

export const AUTO_TUNE_DEFECT_SCORE_CAP = 70;

export const AUTO_TUNE_DEFAULT_CONFIG = {
  mode: 'off',
  maxRounds: 3,
  targetScore: 85,
  requirements: '',
  focusTags: [],
  autoApplyQuality: true,
  allowImageEdit: true,
  stopOnPlateau: true,
  initialCandidates: 1,
  backgroundExecution: true
};

function clampInt(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function normalizeAutoTuneConfig(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const mode = AUTO_TUNE_MODES.includes(source.mode) ? source.mode : AUTO_TUNE_DEFAULT_CONFIG.mode;
  const maxRounds = clampInt(source.maxRounds, AUTO_TUNE_DEFAULT_CONFIG.maxRounds, 1, 8);
  const targetScore = clampInt(source.targetScore, AUTO_TUNE_DEFAULT_CONFIG.targetScore, 50, 100);
  const requirements = String(source.requirements || '').slice(0, 2000);
  const focusTags = [];
  const seen = new Set();
  for (const tag of Array.isArray(source.focusTags) ? source.focusTags : []) {
    const clean = String(tag || '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    focusTags.push(clean);
    if (focusTags.length >= 12) break;
  }
  const autoApplyQuality = source.autoApplyQuality === undefined
    ? AUTO_TUNE_DEFAULT_CONFIG.autoApplyQuality
    : Boolean(source.autoApplyQuality);
  const allowImageEdit = source.allowImageEdit === undefined
    ? AUTO_TUNE_DEFAULT_CONFIG.allowImageEdit
    : Boolean(source.allowImageEdit);
  const stopOnPlateau = source.stopOnPlateau === undefined
    ? AUTO_TUNE_DEFAULT_CONFIG.stopOnPlateau
    : Boolean(source.stopOnPlateau);
  const rawCandidates = Number(source.initialCandidates);
  const initialCandidates = AUTO_TUNE_CANDIDATE_COUNTS.includes(rawCandidates)
    ? rawCandidates
    : AUTO_TUNE_DEFAULT_CONFIG.initialCandidates;
  const backgroundExecution = source.backgroundExecution === undefined
    ? AUTO_TUNE_DEFAULT_CONFIG.backgroundExecution
    : Boolean(source.backgroundExecution);

  return {
    mode,
    maxRounds,
    targetScore,
    requirements,
    focusTags,
    autoApplyQuality,
    allowImageEdit,
    stopOnPlateau,
    initialCandidates,
    backgroundExecution
  };
}

export function loadAutoTunePrefs() {
  const defaults = {
    maxRounds: AUTO_TUNE_DEFAULT_CONFIG.maxRounds,
    targetScore: AUTO_TUNE_DEFAULT_CONFIG.targetScore,
    focusTags: [...AUTO_TUNE_DEFAULT_CONFIG.focusTags],
    autoApplyQuality: AUTO_TUNE_DEFAULT_CONFIG.autoApplyQuality,
    allowImageEdit: AUTO_TUNE_DEFAULT_CONFIG.allowImageEdit,
    stopOnPlateau: AUTO_TUNE_DEFAULT_CONFIG.stopOnPlateau,
    initialCandidates: AUTO_TUNE_DEFAULT_CONFIG.initialCandidates,
    backgroundExecution: AUTO_TUNE_DEFAULT_CONFIG.backgroundExecution
  };
  try {
    if (typeof localStorage === 'undefined') return defaults;
    const raw = localStorage.getItem(AUTO_TUNE_PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = normalizeAutoTuneConfig(JSON.parse(raw));
    return {
      maxRounds: parsed.maxRounds,
      targetScore: parsed.targetScore,
      focusTags: parsed.focusTags,
      autoApplyQuality: parsed.autoApplyQuality,
      allowImageEdit: parsed.allowImageEdit,
      stopOnPlateau: parsed.stopOnPlateau,
      initialCandidates: parsed.initialCandidates,
      backgroundExecution: parsed.backgroundExecution
    };
  } catch {
    return defaults;
  }
}

export function saveAutoTunePrefs(config = {}) {
  try {
    if (typeof localStorage === 'undefined') return;
    const normalized = normalizeAutoTuneConfig(config);
    localStorage.setItem(AUTO_TUNE_PREFS_STORAGE_KEY, JSON.stringify({
      maxRounds: normalized.maxRounds,
      targetScore: normalized.targetScore,
      focusTags: normalized.focusTags,
      autoApplyQuality: normalized.autoApplyQuality,
      allowImageEdit: normalized.allowImageEdit,
      stopOnPlateau: normalized.stopOnPlateau,
      initialCandidates: normalized.initialCandidates,
      backgroundExecution: normalized.backgroundExecution
    }));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function pickLatestCanvasContinuationNode(nodes = []) {
  if (!Array.isArray(nodes) || !nodes.length) return null;
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index];
    if (!node || node.kind === 'video') continue;
    if (node.url || node.prompt) return node;
  }
  return null;
}

export function buildCritiqueRequirementsText({
  requirements = '',
  focusTags = [],
  tagLabels = {}
} = {}) {
  const parts = [];
  const cleanTags = (Array.isArray(focusTags) ? focusTags : [])
    .map((tag) => String(tagLabels[tag] || tag || '').trim())
    .filter(Boolean);
  if (cleanTags.length) {
    parts.push(`Focus: ${cleanTags.join(', ')}`);
  }
  const trimmedReq = String(requirements || '').trim();
  if (trimmedReq) {
    parts.push(trimmedReq);
  }
  return parts.join('\n').trim();
}

function stripJsonCodeFence(text) {
  return String(text || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
}

function tryParseJsonObject(text) {
  const cleaned = stripJsonCodeFence(text);
  if (!cleaned) return null;
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // Fall through to bracket extraction
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const sliced = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      if (sliced && typeof sliced === 'object' && !Array.isArray(sliced)) return sliced;
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeStringList(value, limit = 8) {
  if (!Array.isArray(value)) {
    if (typeof value === 'string' && value.trim()) {
      return [value.trim()];
    }
    return [];
  }
  const out = [];
  for (const item of value) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    out.push(clean);
    if (out.length >= limit) break;
  }
  return out;
}

function sanitizeParamPatch(rawPatch) {
  if (!rawPatch || typeof rawPatch !== 'object' || Array.isArray(rawPatch)) return null;
  const quality = String(rawPatch.quality || '').trim().toLowerCase();
  if (AUTO_TUNE_ALLOWED_QUALITIES.includes(quality)) {
    return { quality };
  }
  return null;
}

function normalizeCritiqueStrategy(rawStrategy) {
  const value = String(rawStrategy || '').trim().toLowerCase();
  if (value === 'image-edit' || value === 'image_edit' || value === 'edit' || value === 'inpaint' || value === 'refine') {
    return 'image-edit';
  }
  if (value === 'keep-best' || value === 'keep_best' || value === 'keep') {
    return 'keep-best';
  }
  return 'reroll';
}

function normalizeBestCandidateIndex(rawIndex) {
  const num = Number(rawIndex);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(8, Math.floor(num));
}

function applyHardDefectGate({ score, passed, criticalDefects }) {
  const hasCriticalDefects = Array.isArray(criticalDefects) && criticalDefects.length > 0;
  if (!hasCriticalDefects) {
    return { score, passed, defectBlocked: false };
  }
  return {
    score: Math.min(score, AUTO_TUNE_DEFECT_SCORE_CAP),
    passed: false,
    defectBlocked: true
  };
}

export function parseCritiqueResponse(input, { targetScore = 85 } = {}) {
  const safeTarget = clampInt(targetScore, 85, 50, 100);
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const nested = typeof input.text === 'string' && input.score === undefined && !input.tunedPrompt
      ? tryParseJsonObject(input.text)
      : null;
    const obj = nested || input;
    const hasScore = obj.score !== undefined && obj.score !== null && Number.isFinite(Number(obj.score));
    const rawScore = hasScore ? clampInt(obj.score, 0, 0, 100) : (obj.passed === true ? safeTarget : 0);
    const rawPassed = typeof obj.passed === 'boolean' ? obj.passed : rawScore >= safeTarget;
    const criticalDefects = normalizeStringList(
      obj.criticalDefects ?? obj.critical_defects ?? obj.hardDefects ?? obj.fatalIssues,
      8
    );
    const gated = applyHardDefectGate({ score: rawScore, passed: rawPassed, criticalDefects });
    const visionUsed = typeof input.visionUsed === 'boolean'
      ? input.visionUsed
      : (typeof obj.visionUsed === 'boolean' ? obj.visionUsed : true);
    return {
      score: gated.score,
      passed: gated.passed,
      defectBlocked: gated.defectBlocked,
      criticalDefects,
      strategy: normalizeCritiqueStrategy(obj.strategy),
      editInstruction: String(obj.editInstruction || obj.edit_instruction || obj.editPrompt || '').trim(),
      visionUsed,
      bestCandidateIndex: normalizeBestCandidateIndex(obj.bestCandidateIndex ?? obj.best_candidate_index),
      summary: String(obj.summary || obj.verdict || obj.reason || '').trim(),
      issues: normalizeStringList(obj.issues),
      suggestions: normalizeStringList(obj.suggestions),
      tunedPrompt: String(obj.tunedPrompt || obj.improvedPrompt || obj.finalPrompt || obj.prompt || '').trim(),
      paramPatch: sanitizeParamPatch(obj.paramPatch),
      raw: String(obj.raw || obj.text || JSON.stringify(obj)),
      model: String(obj.model || input.model || '').trim(),
      parseFailed: false
    };
  }

  const raw = String(input || '').trim();
  const parsed = tryParseJsonObject(raw);
  if (!parsed) {
    return {
      score: 0,
      passed: false,
      defectBlocked: false,
      criticalDefects: [],
      strategy: 'reroll',
      editInstruction: '',
      visionUsed: true,
      bestCandidateIndex: 0,
      summary: raw.slice(0, 400),
      issues: [],
      suggestions: [],
      tunedPrompt: '',
      paramPatch: null,
      raw,
      model: '',
      parseFailed: Boolean(raw)
    };
  }

  const hasScore = parsed.score !== undefined && parsed.score !== null && Number.isFinite(Number(parsed.score));
  const rawScore = hasScore ? clampInt(parsed.score, 0, 0, 100) : (parsed.passed === true ? safeTarget : 0);
  const rawPassed = typeof parsed.passed === 'boolean' ? parsed.passed : rawScore >= safeTarget;
  const criticalDefects = normalizeStringList(
    parsed.criticalDefects ?? parsed.critical_defects ?? parsed.hardDefects ?? parsed.fatalIssues,
    8
  );
  const gated = applyHardDefectGate({ score: rawScore, passed: rawPassed, criticalDefects });
  return {
    score: gated.score,
    passed: gated.passed,
    defectBlocked: gated.defectBlocked,
    criticalDefects,
    strategy: normalizeCritiqueStrategy(parsed.strategy),
    editInstruction: String(parsed.editInstruction || parsed.edit_instruction || parsed.editPrompt || '').trim(),
    visionUsed: typeof parsed.visionUsed === 'boolean' ? parsed.visionUsed : true,
    bestCandidateIndex: normalizeBestCandidateIndex(parsed.bestCandidateIndex ?? parsed.best_candidate_index),
    summary: String(parsed.summary || parsed.verdict || parsed.reason || '').trim(),
    issues: normalizeStringList(parsed.issues),
    suggestions: normalizeStringList(parsed.suggestions),
    tunedPrompt: String(parsed.tunedPrompt || parsed.improvedPrompt || parsed.finalPrompt || parsed.prompt || '').trim(),
    paramPatch: sanitizeParamPatch(parsed.paramPatch),
    raw,
    model: String(parsed.model || '').trim(),
    parseFailed: false
  };
}

export function pickBestCritiqueRound(history = []) {
  if (!Array.isArray(history) || !history.length) return null;
  let best = null;
  for (const item of history) {
    if (!item || typeof item !== 'object' || item.parseFailed) continue;
    if (!best) {
      best = item;
      continue;
    }
    const itemDefects = Array.isArray(item.criticalDefects) ? item.criticalDefects.length : 0;
    const bestDefects = Array.isArray(best.criticalDefects) ? best.criticalDefects.length : 0;
    if (itemDefects !== bestDefects) {
      if (itemDefects < bestDefects) best = item;
      continue;
    }
    const itemScore = clampInt(item.score, 0, 0, 100);
    const bestScore = clampInt(best.score, 0, 0, 100);
    if (itemScore > bestScore) {
      best = item;
      continue;
    }
    if (itemScore === bestScore && Number(item.round || 0) >= Number(best.round || 0)) {
      best = item;
    }
  }
  return best || history[history.length - 1] || null;
}

export function isAutoTunePlateau(history = [], { minDelta = 2, consecutive = 2 } = {}) {
  const valid = (Array.isArray(history) ? history : []).filter((item) => item && !item.parseFailed);
  if (valid.length < consecutive + 1) return false;
  const recent = valid.slice(-(consecutive + 1));
  for (let i = 1; i < recent.length; i += 1) {
    const prev = recent[i - 1];
    const curr = recent[i];
    const prevScore = clampInt(prev.score, 0, 0, 100);
    const currScore = clampInt(curr.score, 0, 0, 100);
    const prevDefects = Array.isArray(prev.criticalDefects) ? prev.criticalDefects.length : 0;
    const currDefects = Array.isArray(curr.criticalDefects) ? curr.criticalDefects.length : 0;
    if (currScore - prevScore >= minDelta) return false;
    if (currDefects < prevDefects) return false;
  }
  return true;
}

export function summarizeCritiqueHistory(history = [], maxEntries = 6) {
  if (!Array.isArray(history) || !history.length) return [];
  return history
    .filter((item) => item && typeof item === 'object')
    .slice(-maxEntries)
    .map((item) => ({
      round: clampInt(item.round, 1, 1, 100),
      score: clampInt(item.score, 0, 0, 100),
      passed: Boolean(item.passed),
      strategy: normalizeCritiqueStrategy(item.strategy),
      criticalDefects: normalizeStringList(item.criticalDefects, 4),
      issues: normalizeStringList(item.issues, 4),
      summary: String(item.summary || item.verdict || '').slice(0, 220)
    }));
}

export function decideNextAutoRunStep({
  mode = 'off',
  round = 1,
  maxRounds = 3,
  targetScore = 85,
  critique = null,
  history = [],
  bestRound = null,
  basePrompt = '',
  editSourceUrl = '',
  autoApplyQuality = true,
  allowImageEdit = true,
  stopOnPlateau = true,
  allowedQualities = []
} = {}) {
  const safeMaxRounds = clampInt(maxRounds, 3, 1, 8);
  const safeRound = clampInt(round, 1, 1, 100);
  const safeTarget = clampInt(targetScore, 85, 50, 100);
  const cleanBasePrompt = String(basePrompt || '').trim();

  if (mode === 'off' || !AUTO_TUNE_MODES.includes(mode)) {
    return { action: 'stop', reason: 'mode_off', nextPrompt: '', paramPatch: null, strategy: 'reroll' };
  }

  if (mode === 'continuous') {
    if (safeRound >= safeMaxRounds) {
      return { action: 'stop', reason: 'max_rounds', nextPrompt: '', paramPatch: null, strategy: 'reroll' };
    }
    if (!cleanBasePrompt) {
      return { action: 'stop', reason: 'empty_prompt', nextPrompt: '', paramPatch: null, strategy: 'reroll' };
    }
    return {
      action: 'continue',
      reason: 'continuous_next',
      nextRound: safeRound + 1,
      nextPrompt: cleanBasePrompt,
      paramPatch: null,
      strategy: 'reroll'
    };
  }

  if (!critique || typeof critique !== 'object') {
    return { action: 'stop', reason: 'no_critique', nextPrompt: '', paramPatch: null, strategy: 'reroll' };
  }

  const criticalDefects = normalizeStringList(critique.criticalDefects, 8);
  const hasCriticalDefects = criticalDefects.length > 0;
  const rawScore = clampInt(critique.score, 0, 0, 100);
  const score = hasCriticalDefects ? Math.min(rawScore, AUTO_TUNE_DEFECT_SCORE_CAP) : rawScore;
  const resolvedBest = bestRound || pickBestCritiqueRound(history);

  if (!hasCriticalDefects && (critique.passed === true || score >= safeTarget)) {
    return {
      action: 'stop',
      reason: 'target_reached',
      nextPrompt: '',
      paramPatch: null,
      score,
      strategy: 'keep-best',
      bestRound: resolvedBest
    };
  }

  if (safeRound >= safeMaxRounds) {
    return {
      action: 'stop',
      reason: 'max_rounds',
      nextPrompt: '',
      paramPatch: null,
      score,
      strategy: 'keep-best',
      bestRound: resolvedBest
    };
  }

  if (stopOnPlateau && Array.isArray(history) && history.length >= 3 && isAutoTunePlateau(history)) {
    return {
      action: 'stop',
      reason: 'plateau',
      nextPrompt: '',
      paramPatch: null,
      score,
      strategy: 'keep-best',
      bestRound: resolvedBest
    };
  }

  const requestedStrategy = normalizeCritiqueStrategy(critique.strategy);
  const editImageUrl = String(resolvedBest?.imageUrl || critique.imageUrl || editSourceUrl || '').trim();
  const useImageEdit = Boolean(allowImageEdit && requestedStrategy === 'image-edit' && editImageUrl);
  const editInstruction = String(critique.editInstruction || '').trim();
  const nextPrompt = useImageEdit
    ? (editInstruction || String(critique.tunedPrompt || '').trim() || cleanBasePrompt)
    : (String(critique.tunedPrompt || '').trim() || cleanBasePrompt);

  if (!nextPrompt) {
    return { action: 'stop', reason: 'empty_prompt', nextPrompt: '', paramPatch: null, score, strategy: 'reroll', bestRound: resolvedBest };
  }

  let paramPatch = null;
  if (autoApplyQuality && critique.paramPatch?.quality) {
    const candidateQuality = String(critique.paramPatch.quality).trim().toLowerCase();
    const validList = Array.isArray(allowedQualities) && allowedQualities.length
      ? allowedQualities
      : AUTO_TUNE_ALLOWED_QUALITIES;
    if (validList.includes(candidateQuality)) {
      paramPatch = { quality: candidateQuality };
    }
  }

  return {
    action: 'continue',
    reason: 'tune_next',
    nextRound: safeRound + 1,
    nextPrompt,
    paramPatch,
    score,
    strategy: useImageEdit ? 'image-edit' : 'reroll',
    editInstruction: useImageEdit ? nextPrompt : '',
    sourceImageUrl: useImageEdit ? editImageUrl : '',
    sourceRound: useImageEdit ? (resolvedBest?.round || safeRound) : 0,
    bestRound: resolvedBest
  };
}

function loadHtmlImageFromUrl(src, { useCors = false } = {}) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('IMAGE_LOAD_FAILED'));
    img.src = src;
  });
}

function blobToDataUrlSafe(blob) {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('FILEREADER_UNAVAILABLE'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('FILEREADER_FAILED'));
    reader.readAsDataURL(blob);
  });
}

function drawImageElementToJpegDataUrl(img, { maxSide = 1024, quality = 0.84, maxDataUrlLength = 4_000_000 } = {}) {
  const naturalWidth = Number(img?.naturalWidth || img?.width || 0);
  const naturalHeight = Number(img?.naturalHeight || img?.height || 0);
  if (!naturalWidth || !naturalHeight) return '';

  const longest = Math.max(naturalWidth, naturalHeight);
  const scale = longest > maxSide ? maxSide / longest : 1;
  const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
  const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
  const compressed = canvas.toDataURL('image/jpeg', quality);
  if (compressed && compressed.startsWith('data:image/') && compressed.length <= maxDataUrlLength) {
    return compressed;
  }
  return '';
}

function findLoadedDomImage(source) {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return null;
  const images = document.querySelectorAll('img');
  for (const el of images) {
    if (!el || !el.complete || !Number(el.naturalWidth || 0)) continue;
    if (el.currentSrc === source || el.src === source) {
      return el;
    }
  }
  return null;
}

function isSafeRemoteOrDataImageUrl(value) {
  const raw = String(value || '').trim();
  return /^data:image\/[a-z0-9.+-]+;base64,/i.test(raw) || /^https?:\/\//i.test(raw);
}

async function compressSingleCandidate(
  source,
  { maxSide = 1024, quality = 0.84, maxDataUrlLength = 4_000_000, resolveProtectedUrl = null } = {}
) {
  if (!source) return '';
  const loadedDomImage = findLoadedDomImage(source);
  if (loadedDomImage) {
    try {
      const fromDom = drawImageElementToJpegDataUrl(loadedDomImage, { maxSide, quality, maxDataUrlLength });
      if (fromDom) return fromDom;
    } catch {
      // Fall through to fresh load path if DOM image canvas is tainted
    }
  }

  let objectUrl = '';
  let fetchedBlob = null;
  let protectedTempBlobUrl = '';
  try {
    let imgSrc = source;
    if (source.startsWith('/studio-api/') && typeof resolveProtectedUrl === 'function') {
      const resolved = String(await resolveProtectedUrl(source) || '').trim();
      if (!resolved || resolved === source) return '';
      if (resolved.startsWith('blob:')) {
        protectedTempBlobUrl = resolved;
      }
      imgSrc = resolved;
    }

    const isInlineOrMemoryUrl = imgSrc.startsWith('data:') || imgSrc.startsWith('blob:');
    if (!isInlineOrMemoryUrl) {
      try {
        const res = await fetch(imgSrc);
        if (res.ok) {
          fetchedBlob = await res.blob();
          objectUrl = URL.createObjectURL(fetchedBlob);
          imgSrc = objectUrl;
        }
      } catch {
        // Fallback to direct Image element with CORS if fetch fails
      }
    }

    const img = await loadHtmlImageFromUrl(imgSrc, { useCors: imgSrc === source && !isInlineOrMemoryUrl });
    const compressed = drawImageElementToJpegDataUrl(img, { maxSide, quality, maxDataUrlLength });
    if (compressed) return compressed;

    if (fetchedBlob) {
      const rawDataUrl = await blobToDataUrlSafe(fetchedBlob).catch(() => '');
      if (rawDataUrl && rawDataUrl.length <= maxDataUrlLength) return rawDataUrl;
    }
    return '';
  } catch {
    if (fetchedBlob) {
      const fallbackDataUrl = await blobToDataUrlSafe(fetchedBlob).catch(() => '');
      if (fallbackDataUrl && fallbackDataUrl.length <= maxDataUrlLength) return fallbackDataUrl;
    }
    return '';
  } finally {
    if (objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectUrl);
    }
    if (protectedTempBlobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(protectedTempBlobUrl);
    }
  }
}

export async function compressImageUrlForCritique(
  url,
  { maxSide = 1024, quality = 0.84, maxDataUrlLength = 4_000_000, fallbackUrls = [], resolveProtectedUrl = null } = {}
) {
  const candidates = [];
  const seen = new Set();
  for (const item of [url, ...(Array.isArray(fallbackUrls) ? fallbackUrls : [])]) {
    const clean = String(item || '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    candidates.push(clean);
  }
  if (!candidates.length) return '';

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    const safe = candidates.find(isSafeRemoteOrDataImageUrl);
    return safe || '';
  }

  // Prefer live DOM-backed URLs or persisted/remote URLs ahead of unmounted blob: URLs
  // so stale blob: references from restored sessions do not log ERR_FILE_NOT_FOUND.
  const orderedCandidates = [...candidates].sort((left, right) => {
    const rank = (candidate) => {
      if (candidate.startsWith('data:')) return 0;
      if (candidate.startsWith('blob:')) return findLoadedDomImage(candidate) ? 1 : 4;
      if (candidate.startsWith('/studio-api/')) return 2;
      return 3;
    };
    return rank(left) - rank(right);
  });

  for (const candidate of orderedCandidates) {
    const compressed = await compressSingleCandidate(candidate, {
      maxSide,
      quality,
      maxDataUrlLength,
      resolveProtectedUrl
    });
    if (compressed) return compressed;
  }

  return orderedCandidates.find(isSafeRemoteOrDataImageUrl) || '';
}
