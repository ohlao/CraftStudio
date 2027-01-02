import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadSession, STUDIO_STANDALONE } from '../../aiGatewayClient.js';
import { resolveProviderRequest } from '../generation/modelSync.js';
import { createHistoryClient } from '../runtime/clients.js';
import { displayResultUrl, isProtectedStudioAsset } from '../util/assets.js';
import {
  AUTO_TUNE_CANDIDATE_COUNTS,
  AUTO_TUNE_FOCUS_TAGS,
  buildCritiqueRequirementsText,
  compressImageUrlForCritique,
  decideNextAutoRunStep,
  loadAutoTunePrefs,
  normalizeAutoTuneConfig,
  pickBestCritiqueRound,
  pickLatestCanvasContinuationNode,
  saveAutoTunePrefs,
  summarizeCritiqueHistory
} from '../util/autoTune.js';
import { usesGatewayAccount } from '../util/providerSettings.js';
import { createReferenceItem } from '../util/reference.js';
import { RESOLUTION_TIER_LABELS } from '../util/resultFiles.js';
import { connectionReady, imageUrlToFile, providerSetupMessage } from '../util/studioHelpers.js';
import { pushStudioToast } from '../util/toastBus.js';

function currentLocaleCode() {
  if (typeof document !== 'undefined') {
    const lang = String(document.documentElement?.lang || '').toLowerCase();
    if (lang.startsWith('en')) return 'en';
  }
  return 'zh';
}

function fileToDataUrlSafe(file) {
  return new Promise((resolve) => {
    if (!file || typeof FileReader === 'undefined') {
      resolve('');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

function mapServerRoundToCritique(roundObj = {}, originalPrompt = '') {
  return {
    round: Number(roundObj.round || 1),
    score: Number(roundObj.score || 0),
    passed: Boolean(roundObj.passed),
    defectBlocked: Boolean(roundObj.defectBlocked),
    criticalDefects: Array.isArray(roundObj.criticalDefects) ? roundObj.criticalDefects : [],
    strategy: String(roundObj.strategy || 'reroll'),
    strategyUsed: String(roundObj.strategyUsed || 'initial'),
    sourceRound: Number(roundObj.sourceRound || 0),
    editInstruction: String(roundObj.editInstruction || ''),
    visionUsed: typeof roundObj.visionUsed === 'boolean' ? roundObj.visionUsed : true,
    bestCandidateIndex: Number(roundObj.bestCandidateIndex || 0),
    summary: String(roundObj.verdict || roundObj.summary || ''),
    issues: Array.isArray(roundObj.issues) ? roundObj.issues : [],
    suggestions: Array.isArray(roundObj.suggestions) ? roundObj.suggestions : [],
    tunedPrompt: String(roundObj.tunedPrompt || ''),
    paramPatch: roundObj.paramPatch && Object.keys(roundObj.paramPatch).length ? roundObj.paramPatch : null,
    imageUrl: String(roundObj.imageUrl || ''),
    candidateUrls: Array.isArray(roundObj.candidateUrls) ? roundObj.candidateUrls : [],
    basePrompt: String(roundObj.prompt || originalPrompt || ''),
    originalPrompt: String(originalPrompt || roundObj.prompt || ''),
    model: String(roundObj.critiqueModel || ''),
    timestamp: Date.parse(roundObj.completedAt || '') || Date.now()
  };
}

/**
 * Manages continuous generation and AI critique Auto-Tune v2 loops:
 * - Hard Defect Gate (criticalDefects blocks pass & caps score)
 * - Smart Reroll vs Targeted Image-Edit strategy branching anchored to bestRound
 * - Round history anti-oscillation context + Best-of-N tracking + Plateau early stop
 * - Optional Round-1 multi-candidate screening
 * - Go server-side persistent background Auto-Tune execution with refresh recovery
 */
export function useAutoTuneSession({
  sessionId = '',
  workspaceFlowMode = 'canvas',
  canvasNodesRef = null,
  mode,
  prompt,
  model = '',
  aspect,
  size,
  quality,
  resolutionTier,
  outputFormat = 'png',
  moderation = 'auto',
  imageQualityOptions = [],
  providerSettings = null,
  promptAssistantClient,
  promptAssistantSettings,
  apiKey,
  isAuthenticated,
  setPrompt,
  setQuality,
  setResults,
  setStatus,
  setMessage,
  onRequireLogin,
  onOpenSettings,
  enqueueGeneration,
  t
}) {
  const [config, setConfig] = useState(() => normalizeAutoTuneConfig({
    ...loadAutoTunePrefs(),
    mode: 'off'
  }));
  const [isLoopRunning, setIsLoopRunning] = useState(false);
  const [isCritiquing, setIsCritiquing] = useState(false);
  const [currentRound, setCurrentRound] = useState(0);
  const [phase, setPhase] = useState('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [latestCritique, setLatestCritique] = useState(null);
  const [history, setHistory] = useState([]);
  const [inspectedRoundNum, setInspectedRoundNum] = useState(0);
  const [critiqueError, setCritiqueError] = useState('');
  const [serverRun, setServerRun] = useState(null);

  const runSeqRef = useRef(0);
  const roundCounterRef = useRef(0);
  const stoppedAtRef = useRef(0);
  const nextTimerRef = useRef(null);
  const serverPollTimerRef = useRef(null);
  const critiqueAbortRef = useRef(null);
  const historyRef = useRef(history);
  historyRef.current = history;
  const serverRunRef = useRef(serverRun);
  serverRunRef.current = serverRun;
  const prevSessionIdRef = useRef(sessionId);

  const configRef = useRef(config);
  configRef.current = config;

  const platformBlocked = Boolean(promptAssistantSettings?.apiKeySource === 'platform');
  const videoBlocked = mode === 'video';
  const canAutoTune = !platformBlocked && !videoBlocked;
  const serverBackgroundSupported = Boolean(STUDIO_STANDALONE);

  const runtimeRef = useRef({});
  runtimeRef.current = {
    sessionId,
    workspaceFlowMode,
    canvasNodesRef,
    mode,
    prompt,
    model,
    aspect,
    size,
    quality,
    resolutionTier,
    outputFormat,
    moderation,
    imageQualityOptions,
    providerSettings,
    platformBlocked,
    promptAssistantClient,
    promptAssistantSettings,
    apiKey,
    isAuthenticated,
    setPrompt,
    setQuality,
    setResults,
    setStatus,
    setMessage,
    onRequireLogin,
    onOpenSettings,
    enqueueGeneration,
    t
  };

  const bestRound = useMemo(() => pickBestCritiqueRound(history), [history]);

  const inspectedCritique = useMemo(() => {
    if (inspectedRoundNum > 0 && Array.isArray(history) && history.length) {
      const matched = history.find((item) => Number(item.round) === Number(inspectedRoundNum));
      if (matched) return matched;
    }
    return latestCritique;
  }, [history, inspectedRoundNum, latestCritique]);

  const clearServerPollTimer = useCallback(() => {
    if (serverPollTimerRef.current) {
      window.clearTimeout(serverPollTimerRef.current);
      serverPollTimerRef.current = null;
    }
  }, []);

  const abortPendingCycle = useCallback(() => {
    runSeqRef.current += 1;
    if (nextTimerRef.current) {
      window.clearTimeout(nextTimerRef.current);
      nextTimerRef.current = null;
    }
    clearServerPollTimer();
    if (critiqueAbortRef.current) {
      critiqueAbortRef.current.abort();
      critiqueAbortRef.current = null;
    }
  }, [clearServerPollTimer]);

  useEffect(() => () => {
    abortPendingCycle();
  }, [abortPendingCycle]);

  useEffect(() => {
    saveAutoTunePrefs(config);
  }, [
    config.maxRounds,
    config.targetScore,
    config.focusTags,
    config.autoApplyQuality,
    config.allowImageEdit,
    config.stopOnPlateau,
    config.initialCandidates,
    config.backgroundExecution
  ]);

  const promoteResultUrl = useCallback((url) => {
    const clean = String(url || '').trim();
    if (!clean) return;
    runtimeRef.current.setResults?.((prev) => {
      const existing = Array.isArray(prev) ? prev.filter((item) => item && item !== clean) : [];
      return [...existing, clean];
    });
  }, []);

  const applyServerRunSnapshot = useCallback((run) => {
    if (!run || typeof run !== 'object') return;
    const rt = runtimeRef.current;
    setServerRun(run);
    const mappedRounds = Array.isArray(run.rounds)
      ? run.rounds.map((item) => mapServerRoundToCritique(item, run.originalPrompt))
      : [];
    if (mappedRounds.length) {
      setHistory(mappedRounds);
      setLatestCritique(mappedRounds[mappedRounds.length - 1]);
      const roundUrls = mappedRounds.map((item) => item.imageUrl).filter(Boolean);
      if (roundUrls.length) {
        rt.setResults?.((prev) => {
          const merged = Array.isArray(prev) ? [...prev] : [];
          for (const u of roundUrls) {
            if (!merged.includes(u)) merged.push(u);
          }
          if (run.bestImageUrl && merged.includes(run.bestImageUrl) && ['converged', 'stopped'].includes(run.status)) {
            return [...merged.filter((item) => item !== run.bestImageUrl), run.bestImageUrl];
          }
          return merged;
        });
      }
    }
    const roundNum = Math.max(1, Number(run.round || mappedRounds.length || 1));
    roundCounterRef.current = roundNum;
    setCurrentRound(roundNum);
    const st = String(run.status || '');
    const ph = String(run.phase || st || 'idle');
    setPhase(ph);
    setIsCritiquing(ph === 'critiquing');
    if (st === 'running' || st === 'queued') {
      setIsLoopRunning(true);
      setCritiqueError('');
      setStatusMessage(
        ph === 'critiquing'
          ? rt.t('autoTune.critiquingRound', '正在对第 {round} 轮结果进行 AI 审片...', { round: roundNum })
          : rt.t('autoTune.backgroundRunActive', '服务端后台执行中 · 刷新不中断')
      );
      return;
    }

    setIsLoopRunning(false);
    setIsCritiquing(false);
    if (st === 'converged') {
      setCritiqueError('');
      setStatusMessage(rt.t('autoTune.targetReached', '第 {round} 轮已达标（{score} 分），自动调优完成！', {
        round: Number(run.bestRound || roundNum),
        score: Number(run.bestScore || 0)
      }));
      if (run.bestImageUrl) promoteResultUrl(run.bestImageUrl);
    } else if (st === 'stopped') {
      setCritiqueError('');
      if (run.stopReason === 'plateau') {
        setStatusMessage(rt.t('autoTune.plateauStopped', '连续多轮未明显提升，已自动止损并锁定最佳成片（第 {bestRound} 轮 · {bestScore} 分）。', {
          bestRound: Number(run.bestRound || roundNum),
          bestScore: Number(run.bestScore || 0)
        }));
      } else {
        setStatusMessage(rt.t('autoTune.maxRoundsReached', '已达到最大调优轮数（{max} 轮），当前得分 {score} 分。', {
          max: Number(run.maxRounds || configRef.current.maxRounds),
          score: Number(run.bestScore || 0)
        }));
      }
      if (run.bestImageUrl) promoteResultUrl(run.bestImageUrl);
    } else if (st === 'cancelled') {
      setStatusMessage(rt.t('autoTune.stoppedHint', '已停止连续任务。'));
    } else if (st === 'failed') {
      const errMsg = String(run.error?.message || run.error?.code || rt.t('autoTune.critiqueFailed', 'AI 审片失败，已停止自动调优。'));
      setCritiqueError(errMsg);
      setStatusMessage(errMsg);
    }
  }, [promoteResultUrl]);

  const pollServerRunLoop = useCallback((runId, activeSeq) => {
    clearServerPollTimer();
    const tick = async () => {
      if (runSeqRef.current !== activeSeq) return;
      try {
        const historyClient = createHistoryClient({ session: loadSession() });
        const latest = await historyClient.getAutoTuneRun(runId);
        if (runSeqRef.current !== activeSeq) return;
        if (latest) {
          applyServerRunSnapshot(latest);
          if (latest.status === 'running' || latest.status === 'queued') {
            serverPollTimerRef.current = window.setTimeout(tick, 2000);
          }
        }
      } catch {
        if (runSeqRef.current === activeSeq) {
          serverPollTimerRef.current = window.setTimeout(tick, 3500);
        }
      }
    };
    serverPollTimerRef.current = window.setTimeout(tick, 1400);
  }, [applyServerRunSnapshot, clearServerPollTimer]);

  // Recover active Go server background Auto-Tune runs on mount or session change
  useEffect(() => {
    if (!STUDIO_STANDALONE) return undefined;
    let active = true;
    const recover = async () => {
      try {
        const historyClient = createHistoryClient({ session: loadSession() });
        const runs = await historyClient.listAutoTuneRuns({ sessionId });
        if (!active || !Array.isArray(runs) || !runs.length) return;
        const activeRun = runs.find((item) => item && (item.status === 'running' || item.status === 'queued'));
        if (!activeRun) return;
        setConfig((prev) => normalizeAutoTuneConfig({
          ...prev,
          mode: 'auto-tune',
          maxRounds: activeRun.maxRounds || prev.maxRounds,
          targetScore: activeRun.targetScore || prev.targetScore
        }));
        applyServerRunSnapshot(activeRun);
        setStatusMessage(runtimeRef.current.t('autoTune.serverRunRecovered', '已恢复刷新前的后台自动调优任务（第 {round}/{max} 轮）。', {
          round: Number(activeRun.round || 1),
          max: Number(activeRun.maxRounds || 3)
        }));
        pollServerRunLoop(activeRun.id, runSeqRef.current);
      } catch {
        // Silent ignore when server does not expose /auto-tune/runs or user not signed in
      }
    };
    recover();
    return () => { active = false; };
  }, [sessionId, isAuthenticated, applyServerRunSnapshot, pollServerRunLoop]);

  useEffect(() => {
    if (prevSessionIdRef.current === sessionId) return;
    prevSessionIdRef.current = sessionId;
    abortPendingCycle();
    roundCounterRef.current = 0;
    stoppedAtRef.current = 0;
    setIsLoopRunning(false);
    setIsCritiquing(false);
    setCurrentRound(0);
    setPhase('idle');
    setStatusMessage('');
    setLatestCritique(null);
    setHistory([]);
    setInspectedRoundNum(0);
    setCritiqueError('');
    setServerRun(null);
  }, [sessionId, abortPendingCycle]);

  useEffect(() => {
    if (videoBlocked && configRef.current.mode !== 'off') {
      abortPendingCycle();
      setConfig((prev) => ({ ...prev, mode: 'off' }));
      setIsLoopRunning(false);
      setIsCritiquing(false);
      setPhase('idle');
      setStatusMessage(runtimeRef.current.t('autoTune.videoUnsupported', '视频模式暂不支持自动连续与 AI 审片。'));
    } else if (platformBlocked && configRef.current.mode === 'auto-tune') {
      abortPendingCycle();
      setConfig((prev) => ({ ...prev, mode: 'off' }));
      setIsLoopRunning(false);
      setIsCritiquing(false);
      setPhase('idle');
      setStatusMessage(runtimeRef.current.t('autoTune.platformUnsupported', '平台供应商暂不支持 AI 审片调优，请前往「设置 → 助手配置（独立）」配置助手供应商，或使用连续工作模式。'));
    }
  }, [videoBlocked, platformBlocked, abortPendingCycle]);

  const setAutoTuneMode = useCallback((nextMode) => {
    const rt = runtimeRef.current;
    const normalized = ['off', 'continuous', 'auto-tune'].includes(nextMode) ? nextMode : 'off';
    if (normalized !== 'off' && rt.mode === 'video') {
      setStatusMessage(rt.t('autoTune.videoUnsupported', '视频模式暂不支持自动连续与 AI 审片。'));
      return;
    }
    if (normalized === 'auto-tune' && rt.platformBlocked) {
      const msg = rt.t('autoTune.platformUnsupported', '平台供应商暂不支持 AI 审片调优，请前往「设置 → 助手配置（独立）」配置助手供应商，或使用连续工作模式。');
      setStatusMessage(msg);
      setCritiqueError(msg);
      rt.setStatus?.('error');
      rt.setMessage?.(msg);
      rt.onOpenSettings?.();
      return;
    }
    abortPendingCycle();
    roundCounterRef.current = 0;
    stoppedAtRef.current = 0;
    setIsLoopRunning(false);
    setIsCritiquing(false);
    setCritiqueError('');
    setCurrentRound(0);
    setPhase('idle');
    setStatusMessage('');
    setConfig((prev) => ({ ...prev, mode: normalized }));
  }, [abortPendingCycle]);

  const setMaxRounds = useCallback((value) => {
    setConfig((prev) => normalizeAutoTuneConfig({ ...prev, maxRounds: value }));
  }, []);

  const setTargetScore = useCallback((value) => {
    setConfig((prev) => normalizeAutoTuneConfig({ ...prev, targetScore: value }));
  }, []);

  const setRequirements = useCallback((value) => {
    setConfig((prev) => normalizeAutoTuneConfig({ ...prev, requirements: value }));
  }, []);

  const toggleFocusTag = useCallback((tag) => {
    if (!AUTO_TUNE_FOCUS_TAGS.includes(tag)) return;
    setConfig((prev) => {
      const exists = prev.focusTags.includes(tag);
      const nextTags = exists ? prev.focusTags.filter((item) => item !== tag) : [...prev.focusTags, tag];
      return normalizeAutoTuneConfig({ ...prev, focusTags: nextTags });
    });
  }, []);

  const setAutoApplyQuality = useCallback((value) => {
    setConfig((prev) => normalizeAutoTuneConfig({ ...prev, autoApplyQuality: Boolean(value) }));
  }, []);

  const setAllowImageEdit = useCallback((value) => {
    setConfig((prev) => normalizeAutoTuneConfig({ ...prev, allowImageEdit: Boolean(value) }));
  }, []);

  const setStopOnPlateau = useCallback((value) => {
    setConfig((prev) => normalizeAutoTuneConfig({ ...prev, stopOnPlateau: Boolean(value) }));
  }, []);

  const setInitialCandidates = useCallback((value) => {
    const num = Number(value);
    const next = AUTO_TUNE_CANDIDATE_COUNTS.includes(num) ? num : 1;
    setConfig((prev) => normalizeAutoTuneConfig({ ...prev, initialCandidates: next }));
  }, []);

  const setBackgroundExecution = useCallback((value) => {
    setConfig((prev) => normalizeAutoTuneConfig({ ...prev, backgroundExecution: Boolean(value) }));
  }, []);

  const stopAutoRun = useCallback(() => {
    const rt = runtimeRef.current;
    const activeServer = serverRunRef.current;
    abortPendingCycle();
    stoppedAtRef.current = Date.now();
    roundCounterRef.current = 0;
    setIsLoopRunning(false);
    setIsCritiquing(false);
    setPhase('stopped');
    setStatusMessage(rt.t('autoTune.stoppedHint', '已停止连续任务。'));
    if (activeServer?.id && (activeServer.status === 'running' || activeServer.status === 'queued')) {
      const historyClient = createHistoryClient({ session: loadSession() });
      historyClient.cancelAutoTuneRun(activeServer.id)
        .then((cancelled) => { if (cancelled) setServerRun(cancelled); })
        .catch(() => {});
    }
  }, [abortPendingCycle]);

  const dismissCritique = useCallback(() => {
    setLatestCritique(null);
    setHistory([]);
    setInspectedRoundNum(0);
    setCritiqueError('');
  }, []);

  const buildTagLabels = (translate) => ({
    clarity: translate('autoTune.tags.clarity', '清晰度'),
    composition: translate('autoTune.tags.composition', '构图'),
    hands: translate('autoTune.tags.hands', '手部细节'),
    text: translate('autoTune.tags.text', '文字准确'),
    lighting: translate('autoTune.tags.lighting', '光影层次'),
    color: translate('autoTune.tags.color', '色彩质感')
  });

  const buildCanvasContinuationOverrides = () => {
    const rt = runtimeRef.current;
    if (rt.workspaceFlowMode !== 'canvas') return {};
    const latestNode = pickLatestCanvasContinuationNode(rt.canvasNodesRef?.current);
    if (!latestNode?.id) return {};
    return {
      selectedCanvasNodeId: latestNode.id,
      selectedCanvasNodeSnapshot: { ...latestNode }
    };
  };

  const shouldStartServerRun = useCallback((task = null) => {
    const cfg = configRef.current;
    const rt = runtimeRef.current;
    if (!STUDIO_STANDALONE || cfg.mode !== 'auto-tune' || !cfg.backgroundExecution) return false;
    if (rt.videoBlocked || rt.platformBlocked) return false;
    const activeMode = task?.mode || rt.mode;
    if (activeMode === 'video' || activeMode === 'mask') return false;
    return true;
  }, []);

  const startServerAutoTuneRun = useCallback(async (task = null) => {
    const rt = runtimeRef.current;
    const cfg = configRef.current;
    const basePrompt = String(task?.prompt || rt.prompt || '').trim();
    if (!basePrompt) return false;

    const genSettings = rt.providerSettings || rt.promptAssistantSettings;
    const genProviderReq = resolveProviderRequest(genSettings, rt.apiKey);
    const critProviderReq = resolveProviderRequest(rt.promptAssistantSettings, rt.apiKey);
    const requirementsText = buildCritiqueRequirementsText({
      requirements: cfg.requirements,
      focusTags: cfg.focusTags,
      tagLabels: buildTagLabels(rt.t)
    });

    const refItems = Array.isArray(task?.referenceItems) ? task.referenceItems : [];
    const encodedImages = [];
    for (const item of refItems.slice(0, 4)) {
      if (!item?.file) continue;
      const du = await fileToDataUrlSafe(item.file);
      if (du) encodedImages.push({ dataUrl: du, name: item.file.name || 'reference.png' });
    }

    abortPendingCycle();
    const activeSeq = runSeqRef.current;
    setHistory([]);
    setLatestCritique(null);
    setInspectedRoundNum(0);
    setCritiqueError('');
    setIsLoopRunning(true);
    setCurrentRound(1);
    setPhase('generating');
    setStatusMessage(rt.t('autoTune.backgroundRunActive', '服务端后台执行中 · 刷新不中断'));

    try {
      const historyClient = createHistoryClient({ session: loadSession() });
      const run = await historyClient.startAutoTuneRun({
        sessionId: rt.sessionId || '',
        prompt: basePrompt,
        mode: encodedImages.length ? 'edit' : 'image',
        model: task?.model || rt.model || '',
        aspectRatio: task?.aspect || rt.aspect || '',
        size: task?.size || rt.size || 'auto',
        quality: task?.quality || rt.quality || 'auto',
        resolutionTier: task?.resolutionTier || rt.resolutionTier || '',
        outputFormat: task?.outputFormat || rt.outputFormat || 'png',
        moderation: task?.moderation || rt.moderation || 'auto',
        ...(encodedImages.length ? { images: encodedImages } : {}),
        ...genProviderReq,
        critique: {
          ...critProviderReq,
          model: rt.promptAssistantSettings?.responsesModel || ''
        },
        requirements: requirementsText,
        maxRounds: cfg.maxRounds,
        targetScore: cfg.targetScore,
        allowImageEdit: cfg.allowImageEdit,
        stopOnPlateau: cfg.stopOnPlateau,
        autoApplyQuality: cfg.autoApplyQuality,
        initialCandidates: cfg.initialCandidates,
        language: currentLocaleCode()
      });
      if (!run?.id) return false;
      applyServerRunSnapshot(run);
      pollServerRunLoop(run.id, activeSeq);
      return true;
    } catch (error) {
      // Graceful fallback to local Auto-Tune loop when server endpoint is unavailable (404/501)
      if (error?.status === 404 || error?.status === 501 || error?.code === 'NOT_FOUND') {
        setIsLoopRunning(false);
        setPhase('idle');
        setStatusMessage('');
        return false;
      }
      setIsLoopRunning(false);
      setPhase('error');
      const errMsg = error?.message || rt.t('autoTune.critiqueFailed', 'AI 审片失败，已停止自动调优。');
      setCritiqueError(errMsg);
      setStatusMessage(errMsg);
      rt.setStatus?.('error');
      rt.setMessage?.(errMsg);
      return true;
    }
  }, [abortPendingCycle, applyServerRunSnapshot, pollServerRunLoop]);

  const runSingleCritique = useCallback(async ({
    url,
    candidateUrls = [],
    basePrompt,
    priorHistory = [],
    round = 1,
    maxRounds = 3,
    meta = {},
    signal
  }) => {
    const rt = runtimeRef.current;
    const cfg = configRef.current;
    const historyClient = createHistoryClient({ session: loadSession() });
    const resolveProtected = (candidate) => (
      isProtectedStudioAsset(candidate) ? historyClient.resolveAssetUrl(candidate) : candidate
    );

    const matchingNode = Array.isArray(rt.canvasNodesRef?.current)
      ? [...rt.canvasNodesRef.current].reverse().find((node) => node?.url === url || node?.persistedUrl === url)
      : null;
    const fallbackUrls = [
      ...(Array.isArray(meta?.fallbackUrls) ? meta.fallbackUrls : []),
      matchingNode?.persistedUrl,
      matchingNode?.fallbackUrl,
      matchingNode?.url
    ].filter(Boolean);

    const compressedCandidates = [];
    if (Array.isArray(candidateUrls) && candidateUrls.length > 1) {
      for (const candUrl of candidateUrls.slice(0, 4)) {
        const compressed = await compressImageUrlForCritique(candUrl, { resolveProtectedUrl: resolveProtected });
        if (compressed) compressedCandidates.push(compressed);
      }
    }

    const compressedUrl = compressedCandidates[0] || await compressImageUrlForCritique(url, {
      fallbackUrls,
      resolveProtectedUrl: resolveProtected
    });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const isDataImage = /^data:image\/[a-z0-9.+-]+;base64,/i.test(compressedUrl);
    const isHttpImage = /^https?:\/\//i.test(compressedUrl);
    if (!isDataImage && !isHttpImage) {
      throw new Error(rt.t('autoTune.imageUnreadable', '当前图片资源已失效或无法读取，请重新生成或从历史图库重新打开后再试。'));
    }

    const providerRequest = resolveProviderRequest(rt.promptAssistantSettings, rt.apiKey);
    const requirementsText = buildCritiqueRequirementsText({
      requirements: cfg.requirements,
      focusTags: cfg.focusTags,
      tagLabels: buildTagLabels(rt.t)
    });
    const resTier = meta?.resolutionTier || rt.resolutionTier;
    const result = await rt.promptAssistantClient.critiqueGeneratedImage({
      ...providerRequest,
      model: rt.promptAssistantSettings.responsesModel,
      imageDataUrl: isDataImage ? compressedUrl : '',
      imageUrl: isHttpImage ? compressedUrl : '',
      ...(compressedCandidates.length > 1 ? { candidateImages: compressedCandidates } : {}),
      prompt: basePrompt,
      requirements: requirementsText,
      history: summarizeCritiqueHistory(priorHistory),
      targetScore: cfg.targetScore,
      round,
      maxRounds,
      aspectRatio: meta?.aspectRatio || rt.aspect,
      size: meta?.size || rt.size,
      quality: meta?.quality || rt.quality,
      resolutionTier: RESOLUTION_TIER_LABELS[resTier] || resTier || '',
      language: currentLocaleCode(),
      signal
    });

    const chosenIdx = candidateUrls.length > 1
      ? Math.min(Math.max(0, Number(result.bestCandidateIndex || 0)), candidateUrls.length - 1)
      : 0;
    const chosenUrl = candidateUrls.length > 1 ? candidateUrls[chosenIdx] : url;

    return {
      ...result,
      round,
      imageUrl: chosenUrl,
      candidateUrls: candidateUrls.length > 1 ? candidateUrls : [url],
      bestCandidateIndex: chosenIdx,
      basePrompt,
      timestamp: Date.now()
    };
  }, []);

  const onImageRoundFailed = useCallback(({ reason = 'failed' } = {}) => {
    if (!isLoopRunning && configRef.current.mode === 'off') return;
    abortPendingCycle();
    setIsLoopRunning(false);
    setIsCritiquing(false);
    setPhase(reason === 'stopped' ? 'stopped' : 'error');
    if (reason === 'stopped') {
      setStatusMessage(runtimeRef.current.t('autoTune.stoppedHint', '已停止连续任务。'));
    }
  }, [isLoopRunning, abortPendingCycle]);

  const onImageRoundComplete = useCallback(async ({
    urls = [],
    basePrompt = '',
    generationMeta = {},
    roundMode = 'image',
    fromAutoTune = false,
    task = null
  } = {}) => {
    const rt = runtimeRef.current;
    const cfg = configRef.current;
    if (cfg.mode === 'off' || roundMode === 'video' || !Array.isArray(urls) || !urls.length) return;
    if (generationMeta?.batchTotal > 1 && (Number(generationMeta.batchIndex || 0) + 1) < generationMeta.batchTotal) {
      return;
    }

    const isAutoTuneContinuation = Boolean(fromAutoTune || task?.fromAutoTune);
    const taskCreatedAt = Date.parse(generationMeta?.createdAt || '') || 0;
    if (!isAutoTuneContinuation && stoppedAtRef.current && taskCreatedAt && taskCreatedAt <= stoppedAtRef.current) {
      return;
    }
    if (!isAutoTuneContinuation) {
      roundCounterRef.current = 1;
      stoppedAtRef.current = 0;
      setHistory([]);
      setInspectedRoundNum(0);
    }
    const activeSeq = runSeqRef.current;
    const roundNum = Math.max(1, Number(task?.autoTuneRound || 0) || roundCounterRef.current || 1);
    roundCounterRef.current = roundNum;
    setCurrentRound(roundNum);

    if (cfg.mode === 'continuous') {
      const decision = decideNextAutoRunStep({
        mode: 'continuous',
        round: roundNum,
        maxRounds: cfg.maxRounds,
        basePrompt
      });
      if (decision.action !== 'continue') {
        setIsLoopRunning(false);
        setPhase('converged');
        setStatusMessage(rt.t('autoTune.continuousDone', '连续生成已完成（共 {count} 轮）。', { count: roundNum }));
        return;
      }
      setIsLoopRunning(true);
      setPhase('scheduled');
      setStatusMessage(rt.t('autoTune.schedulingNext', '第 {round}/{max} 轮已完成，即将继续下一轮...', {
        round: roundNum,
        max: cfg.maxRounds
      }));
      nextTimerRef.current = window.setTimeout(() => {
        nextTimerRef.current = null;
        if (runSeqRef.current !== activeSeq || configRef.current.mode !== 'continuous') return;
        roundCounterRef.current = decision.nextRound;
        setCurrentRound(decision.nextRound);
        setPhase('generating');
        const enqueued = rt.enqueueGeneration?.({
          prompt: decision.nextPrompt,
          rawPrompt: decision.nextPrompt,
          preservePrompt: true,
          fromAutoTune: true,
          autoTuneRound: decision.nextRound,
          ...buildCanvasContinuationOverrides()
        });
        if (!enqueued) {
          setIsLoopRunning(false);
          setPhase('error');
        }
      }, 500);
      return;
    }

    if (cfg.mode === 'auto-tune') {
      if (rt.platformBlocked) {
        const msg = rt.t('autoTune.platformUnsupported', '平台供应商暂不支持 AI 审片调优，请前往「设置 → 助手配置（独立）」配置助手供应商，或使用连续工作模式。');
        setIsLoopRunning(false);
        setPhase('error');
        setCritiqueError(msg);
        rt.setStatus?.('error');
        rt.setMessage?.(msg);
        rt.onOpenSettings?.();
        return;
      }
      if (usesGatewayAccount(rt.promptAssistantSettings) && !rt.isAuthenticated) {
        setIsLoopRunning(false);
        setPhase('error');
        rt.onRequireLogin?.();
        return;
      }
      const providerRequest = resolveProviderRequest(rt.promptAssistantSettings, rt.apiKey);
      if (!connectionReady(rt.promptAssistantSettings, rt.apiKey, rt.isAuthenticated)) {
        setIsLoopRunning(false);
        setPhase('error');
        setCritiqueError(providerSetupMessage(rt.promptAssistantSettings, providerRequest, rt.t));
        return;
      }

      const controller = new AbortController();
      critiqueAbortRef.current = controller;
      setIsLoopRunning(true);
      setIsCritiquing(true);
      setCritiqueError('');
      setPhase('critiquing');
      setStatusMessage(rt.t('autoTune.critiquingRound', '正在对第 {round} 轮结果进行 AI 审片...', { round: roundNum }));

      try {
        const priorHistory = isAutoTuneContinuation ? historyRef.current : [];
        const critiqueRecord = await runSingleCritique({
          url: urls[0],
          candidateUrls: urls,
          basePrompt,
          priorHistory,
          round: roundNum,
          maxRounds: cfg.maxRounds,
          meta: generationMeta,
          signal: controller.signal
        });
        if (runSeqRef.current !== activeSeq || controller.signal.aborted) return;

        critiqueAbortRef.current = null;
        setIsCritiquing(false);
        const nextHistory = [...priorHistory, critiqueRecord].slice(-8);
        setLatestCritique(critiqueRecord);
        setHistory(nextHistory);
        setInspectedRoundNum(0);

        const nextBest = pickBestCritiqueRound(nextHistory);
        const decision = decideNextAutoRunStep({
          mode: 'auto-tune',
          round: roundNum,
          maxRounds: cfg.maxRounds,
          targetScore: cfg.targetScore,
          critique: critiqueRecord,
          history: nextHistory,
          bestRound: nextBest,
          basePrompt,
          editSourceUrl: critiqueRecord.imageUrl,
          autoApplyQuality: cfg.autoApplyQuality,
          allowImageEdit: cfg.allowImageEdit,
          stopOnPlateau: cfg.stopOnPlateau,
          allowedQualities: rt.imageQualityOptions
        });

        if (decision.action !== 'continue') {
          setIsLoopRunning(false);
          if (decision.reason === 'target_reached') {
            setPhase('converged');
            setStatusMessage(rt.t('autoTune.targetReached', '第 {round} 轮已达标（{score} 分），自动调优完成！', {
              round: roundNum,
              score: critiqueRecord.score
            }));
            if (critiqueRecord.imageUrl) promoteResultUrl(critiqueRecord.imageUrl);
          } else if (decision.reason === 'plateau') {
            setPhase('stopped');
            const winner = decision.bestRound || nextBest || critiqueRecord;
            setStatusMessage(rt.t('autoTune.plateauStopped', '连续多轮未明显提升，已自动止损并锁定最佳成片（第 {bestRound} 轮 · {bestScore} 分）。', {
              bestRound: winner.round,
              bestScore: winner.score
            }));
            if (winner?.imageUrl) promoteResultUrl(winner.imageUrl);
          } else {
            setPhase('stopped');
            const winner = decision.bestRound || nextBest || critiqueRecord;
            setStatusMessage(rt.t('autoTune.maxRoundsReached', '已达到最大调优轮数（{max} 轮），当前得分 {score} 分。', {
              max: cfg.maxRounds,
              score: winner.score
            }));
            if (winner?.imageUrl && winner.round !== roundNum) promoteResultUrl(winner.imageUrl);
          }
          return;
        }

        rt.setPrompt?.(decision.nextPrompt);
        if (decision.paramPatch?.quality) {
          rt.setQuality?.(decision.paramPatch.quality);
        }
        setPhase('scheduled');
        if (decision.strategy === 'image-edit' && decision.sourceImageUrl) {
          setStatusMessage(rt.t('autoTune.schedulingEditNext', '第 {round} 轮得分 {score}，将基于第 {sourceRound} 轮原图执行局部精修（第 {next} 轮）...', {
            round: roundNum,
            score: critiqueRecord.score,
            sourceRound: decision.sourceRound || roundNum,
            next: decision.nextRound
          }));
        } else {
          setStatusMessage(rt.t('autoTune.schedulingTunedNext', '第 {round} 轮得分 {score}，已优化提示词，即将生成第 {next} 轮...', {
            round: roundNum,
            score: critiqueRecord.score,
            next: decision.nextRound
          }));
        }

        nextTimerRef.current = window.setTimeout(async () => {
          nextTimerRef.current = null;
          if (runSeqRef.current !== activeSeq || configRef.current.mode !== 'auto-tune') return;
          roundCounterRef.current = decision.nextRound;
          setCurrentRound(decision.nextRound);
          setPhase('generating');

          let editOverrides = {};
          if (decision.strategy === 'image-edit' && decision.sourceImageUrl) {
            try {
              const file = await imageUrlToFile(
                displayResultUrl(decision.sourceImageUrl),
                `auto-tune-r${decision.sourceRound || roundNum}.png`
              );
              editOverrides = {
                mode: 'edit',
                referenceItems: [createReferenceItem(file, 'identity')],
                count: 1
              };
            } catch {
              // Gracefully fall back to reroll if image bytes cannot be loaded into File
              editOverrides = { mode: 'image', count: 1 };
            }
          } else {
            editOverrides = { count: 1 };
          }

          if (runSeqRef.current !== activeSeq || configRef.current.mode !== 'auto-tune') return;
          const enqueued = rt.enqueueGeneration?.({
            prompt: decision.nextPrompt,
            rawPrompt: decision.nextPrompt,
            preservePrompt: true,
            fromAutoTune: true,
            autoTuneRound: decision.nextRound,
            ...buildCanvasContinuationOverrides(),
            ...editOverrides,
            ...(decision.paramPatch || {})
          });
          if (!enqueued) {
            setIsLoopRunning(false);
            setPhase('error');
          }
        }, 500);
      } catch (error) {
        if (error?.name === 'AbortError' || runSeqRef.current !== activeSeq) return;
        critiqueAbortRef.current = null;
        setIsCritiquing(false);
        setIsLoopRunning(false);
        setPhase('error');
        setCritiqueError(error?.message || rt.t('autoTune.critiqueFailed', 'AI 审片失败，已停止自动调优。'));
      }
    }
  }, [runSingleCritique, promoteResultUrl]);

  const critiqueResult = useCallback(async (url, _index = 0, meta = {}) => {
    const rt = runtimeRef.current;
    const targetUrl = String(url || meta?.fallbackUrls?.[0] || '').trim();
    if (!targetUrl) {
      setStatusMessage(rt.t('autoTune.noImageToCritique', '暂无可审片的生成图片。'));
      return null;
    }
    if (isCritiquing) return null;
    if (rt.platformBlocked) {
      const msg = rt.t('autoTune.platformUnsupported', '平台供应商暂不支持 AI 审片调优，请前往「设置 → 助手配置（独立）」配置助手供应商，或使用连续工作模式。');
      setCritiqueError(msg);
      setStatusMessage(msg);
      rt.setStatus?.('error');
      rt.setMessage?.(msg);
      rt.onOpenSettings?.();
      return null;
    }
    if (usesGatewayAccount(rt.promptAssistantSettings) && !rt.isAuthenticated) {
      rt.onRequireLogin?.();
      return null;
    }
    const providerRequest = resolveProviderRequest(rt.promptAssistantSettings, rt.apiKey);
    if (!connectionReady(rt.promptAssistantSettings, rt.apiKey, rt.isAuthenticated)) {
      const setupMsg = providerSetupMessage(rt.promptAssistantSettings, providerRequest, rt.t);
      setCritiqueError(setupMsg);
      rt.setStatus?.('error');
      rt.setMessage?.(setupMsg);
      rt.onOpenSettings?.();
      return null;
    }

    abortPendingCycle();
    const activeSeq = runSeqRef.current;
    const controller = new AbortController();
    critiqueAbortRef.current = controller;
    setIsCritiquing(true);
    setCritiqueError('');
    setPhase('critiquing');
    setStatusMessage(rt.t('autoTune.critiquing', 'AI 审片中...'));

    try {
      const targetPrompt = String(meta?.generationPrompt || meta?.prompt || rt.prompt || '').trim();
      const critiqueRecord = await runSingleCritique({
        url: targetUrl,
        basePrompt: targetPrompt,
        priorHistory: historyRef.current,
        round: Math.max(1, historyRef.current.length + 1),
        maxRounds: configRef.current.maxRounds,
        meta,
        signal: controller.signal
      });
      if (runSeqRef.current !== activeSeq || controller.signal.aborted) return null;
      critiqueAbortRef.current = null;
      setIsCritiquing(false);
      setLatestCritique(critiqueRecord);
      setHistory((prev) => [...prev, critiqueRecord].slice(-8));
      setInspectedRoundNum(0);
      setPhase(critiqueRecord.passed ? 'converged' : 'idle');
      setStatusMessage(rt.t('autoTune.critiqueDone', 'AI 审片完成，得分 {score} 分。', { score: critiqueRecord.score }));
      return critiqueRecord;
    } catch (error) {
      if (error?.name === 'AbortError' || runSeqRef.current !== activeSeq) return null;
      critiqueAbortRef.current = null;
      setIsCritiquing(false);
      setPhase('error');
      const errMsg = error?.message || rt.t('autoTune.critiqueFailed', 'AI 审片失败，已停止自动调优。');
      setCritiqueError(errMsg);
      return null;
    }
  }, [isCritiquing, abortPendingCycle, runSingleCritique]);

  const applyLatestTunedPrompt = useCallback((andRegenerate = false) => {
    const rt = runtimeRef.current;
    const cfg = configRef.current;
    const activeRecord = inspectedCritique || latestCritique;
    const nextPrompt = String(activeRecord?.tunedPrompt || activeRecord?.editInstruction || '').trim();
    if (!nextPrompt) return;
    const prevPrompt = String(rt.prompt ?? '');
    const prevQuality = rt.quality;
    rt.setPrompt?.(nextPrompt);
    let patch = null;
    if (cfg.autoApplyQuality && activeRecord?.paramPatch?.quality) {
      const candidate = String(activeRecord.paramPatch.quality).trim().toLowerCase();
      if (!rt.imageQualityOptions?.length || rt.imageQualityOptions.includes(candidate)) {
        rt.setQuality?.(candidate);
        patch = { quality: candidate };
      }
    }
    const appliedMsg = rt.t('autoTune.promptApplied', '已采纳调优提示词。');
    setStatusMessage(appliedMsg);
    pushStudioToast({
      title: appliedMsg,
      variant: 'success',
      action: prevPrompt && prevPrompt !== nextPrompt
        ? {
          label: rt.t('toast.undo', '撤销'),
          onClick: () => {
            rt.setPrompt?.(prevPrompt);
            if (patch && prevQuality) rt.setQuality?.(prevQuality);
          }
        }
        : null
    });
    if (andRegenerate) {
      rt.enqueueGeneration?.({
        prompt: nextPrompt,
        rawPrompt: nextPrompt,
        preservePrompt: true,
        ...(patch || {})
      });
    }
  }, [inspectedCritique, latestCritique]);

  const selectCritiqueRound = useCallback((roundNum) => {
    setInspectedRoundNum(Number(roundNum || 0));
  }, []);

  const adoptRoundResult = useCallback((roundRecord) => {
    const target = roundRecord || bestRound || latestCritique;
    if (!target?.imageUrl) return;
    promoteResultUrl(target.imageUrl);
    setInspectedRoundNum(Number(target.round || 0));
    pushStudioToast({
      title: runtimeRef.current.t('autoTune.adoptedRoundToast', '已切换显示第 {round} 轮成片（{score} 分）。', {
        round: target.round,
        score: target.score
      }),
      variant: 'success'
    });
  }, [bestRound, latestCritique, promoteResultUrl]);

  const hydrateDemoCritique = useCallback(({ history: demoHistory = [], phase: demoPhase = 'converged', statusMessage: demoMsg = '' } = {}) => {
    abortPendingCycle();
    setIsLoopRunning(false);
    setIsCritiquing(false);
    setCritiqueError('');
    setServerRun(null);
    setHistory(demoHistory);
    setLatestCritique(demoHistory[demoHistory.length - 1] || null);
    setInspectedRoundNum(0);
    setCurrentRound(demoHistory.length);
    setPhase(demoPhase);
    setStatusMessage(demoMsg);
  }, [abortPendingCycle]);

  return useMemo(() => ({
    mode: config.mode,
    setMode: setAutoTuneMode,
    maxRounds: config.maxRounds,
    setMaxRounds,
    targetScore: config.targetScore,
    setTargetScore,
    requirements: config.requirements,
    setRequirements,
    focusTags: config.focusTags,
    toggleFocusTag,
    autoApplyQuality: config.autoApplyQuality,
    setAutoApplyQuality,
    allowImageEdit: config.allowImageEdit,
    setAllowImageEdit,
    stopOnPlateau: config.stopOnPlateau,
    setStopOnPlateau,
    initialCandidates: config.initialCandidates,
    setInitialCandidates,
    backgroundExecution: config.backgroundExecution,
    setBackgroundExecution,
    serverBackgroundSupported,
    serverRun,
    enabled: config.mode !== 'off',
    isLoopRunning,
    isCritiquing,
    currentRound,
    phase,
    statusMessage,
    latestCritique: inspectedCritique,
    rawLatestCritique: latestCritique,
    bestRound,
    history,
    inspectedRoundNum,
    selectCritiqueRound,
    adoptRoundResult,
    critiqueError,
    canAutoTune,
    platformBlocked,
    videoBlocked,
    stopAutoRun,
    shouldStartServerRun,
    startServerAutoTuneRun,
    critiqueResult,
    applyLatestTunedPrompt,
    dismissCritique,
    hydrateDemoCritique,
    onImageRoundComplete,
    onImageRoundFailed
  }), [
    config,
    setAutoTuneMode,
    setMaxRounds,
    setTargetScore,
    setRequirements,
    toggleFocusTag,
    setAutoApplyQuality,
    setAllowImageEdit,
    setStopOnPlateau,
    setInitialCandidates,
    setBackgroundExecution,
    serverBackgroundSupported,
    serverRun,
    isLoopRunning,
    isCritiquing,
    currentRound,
    phase,
    statusMessage,
    inspectedCritique,
    latestCritique,
    bestRound,
    history,
    inspectedRoundNum,
    selectCritiqueRound,
    adoptRoundResult,
    critiqueError,
    canAutoTune,
    platformBlocked,
    videoBlocked,
    stopAutoRun,
    shouldStartServerRun,
    startServerAutoTuneRun,
    critiqueResult,
    applyLatestTunedPrompt,
    dismissCritique,
    hydrateDemoCritique,
    onImageRoundComplete,
    onImageRoundFailed
  ]);
}
