import { memo, useMemo } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  EyeOff,
  LoaderCircle,
  Play,
  ShieldAlert,
  SlidersHorizontal,
  X
} from 'lucide-react';
import { computeWordDiff } from '../util/uxPrimitives.js';
import '../../styles/studio.auto-tune-critique.css';

function defaultTranslate(_key, fallback, vars) {
  if (!vars) return fallback;
  return String(fallback || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name) => (
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : ''
  ));
}

export const AutoTuneCritiqueCard = memo(function AutoTuneCritiqueCard({ autoTune, t = defaultTranslate }) {
  if (!autoTune) return null;
  const {
    latestCritique = null,
    bestRound = null,
    history = [],
    isCritiquing = false,
    critiqueError = '',
    targetScore = 85,
    selectCritiqueRound,
    adoptRoundResult,
    applyLatestTunedPrompt,
    dismissCritique
  } = autoTune;

  const originalPrompt = String(latestCritique?.originalPrompt || latestCritique?.basePrompt || autoTune.basePrompt || '').trim();
  const tunedPrompt = String(latestCritique?.tunedPrompt || '').trim();
  const diffParts = useMemo(() => {
    if (!originalPrompt || !tunedPrompt || originalPrompt === tunedPrompt) return null;
    return computeWordDiff(originalPrompt, tunedPrompt);
  }, [originalPrompt, tunedPrompt]);

  if (!latestCritique && !isCritiquing && !critiqueError) {
    return null;
  }

  const criticalDefects = Array.isArray(latestCritique?.criticalDefects) ? latestCritique.criticalDefects : [];
  const hasCriticalDefects = criticalDefects.length > 0;
  const passed = Boolean(latestCritique && !hasCriticalDefects && (latestCritique.passed || latestCritique.score >= targetScore));
  const isImageEditStrategy = latestCritique?.strategy === 'image-edit';
  const visionFallback = Boolean(latestCritique && latestCritique.visionUsed === false);
  const cardStateClass = isCritiquing
    ? 'isCritiquing'
    : (critiqueError && !latestCritique) || hasCriticalDefects
      ? 'isError'
      : passed
        ? 'isPassed'
        : 'isNeedsTune';

  return (
    <section className={`autoTuneCritiqueCard ${cardStateClass}`} aria-live="polite">
      <div className="autoTuneCritiqueHead">
        <div className="autoTuneCritiqueTitleGroup">
          <span className="autoTuneCritiqueRound">
            {`R${latestCritique?.round || 1}`}
          </span>
          {isCritiquing ? (
            <strong className="autoTuneCritiqueHeading">
              <LoaderCircle size={14} className="spin" />
              <span>{t('autoTune.critiquing', 'AI 审片中...')}</span>
            </strong>
          ) : critiqueError && !latestCritique ? (
            <strong className="autoTuneCritiqueHeading">
              <AlertTriangle size={14} />
              <span>{critiqueError}</span>
            </strong>
          ) : (
            <strong className="autoTuneCritiqueHeading">
              {passed ? <CheckCircle2 size={15} /> : hasCriticalDefects ? <ShieldAlert size={15} /> : <SlidersHorizontal size={15} />}
              <span>
                {passed
                  ? t('autoTune.passedBadge', '已达标')
                  : t('autoTune.needsTuneBadge', '待优化')}
              </span>
            </strong>
          )}
          {latestCritique && !passed ? (
            <span className={`autoTuneStrategyPill ${isImageEditStrategy ? 'isEdit' : ''}`}>
              {isImageEditStrategy
                ? t('autoTune.strategyEditBadge', '原图精修')
                : t('autoTune.strategyRerollBadge', '整图重绘')}
            </span>
          ) : null}
          {history.length > 1 ? (
            <div className="autoTuneHistoryPills" role="tablist" aria-label={t('autoTune.title', '连续工作与 AI 调优')}>
              {history.map((item) => {
                const isActive = Number(item.round) === Number(latestCritique?.round);
                const isBest = Boolean(bestRound && Number(bestRound.round) === Number(item.round));
                return (
                  <button
                    key={`round-${item.round}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`autoTuneHistoryPill${isActive ? ' isActive' : ''}${isBest ? ' isBest' : ''}`}
                    onClick={() => selectCritiqueRound?.(item.round)}
                  >
                    <span>{`R${item.round}:${item.score}`}</span>
                    {isBest ? <Award size={11} aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="autoTuneCritiqueHeadRight">
          {latestCritique ? (
            <span className={`autoTuneScorePill ${passed ? 'isPassed' : 'isPending'}`}>
              {t('autoTune.scoreValue', '{score} 分', { score: latestCritique.score })}
            </span>
          ) : null}
          <button
            type="button"
            className="autoTuneDismissBtn"
            onClick={() => dismissCritique?.()}
            aria-label={t('autoTune.dismiss', '收起诊断')}
            title={t('autoTune.dismiss', '收起诊断')}
          >
            <X size={14} />
            <span>{t('autoTune.dismiss', '收起诊断')}</span>
          </button>
        </div>
      </div>

      {visionFallback ? (
        <div className="autoTuneVisionBanner" role="status">
          <EyeOff size={14} aria-hidden="true" />
          <span>{t('autoTune.visionFallbackNotice', '当前审片模型未支持图片视觉输入，本次仅基于提示词文本评估；建议切换支持视觉的模型（如 GPT-4o / Gemini）。')}</span>
        </div>
      ) : null}

      {hasCriticalDefects ? (
        <div className="autoTuneDefectBlock" role="alert">
          <strong>
            <ShieldAlert size={13} aria-hidden="true" />
            <span>{t('autoTune.criticalDefectsTitle', '硬伤拦截（分数上限 70）')}</span>
          </strong>
          <ul>
            {criticalDefects.map((defect, idx) => (
              <li key={`defect-${idx}`}>{defect}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {latestCritique?.summary ? (
        <p className="autoTuneCritiqueSummary">{latestCritique.summary}</p>
      ) : null}

      {(latestCritique?.issues?.length || latestCritique?.suggestions?.length) ? (
        <div className="autoTuneCritiqueLists">
          {latestCritique.issues?.length ? (
            <div className="autoTuneCritiqueListBlock">
              <span>{t('autoTune.issuesTitle', '发现问题')}</span>
              <ul>
                {latestCritique.issues.map((issue, idx) => (
                  <li key={`${idx}-${issue}`}>{issue}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {latestCritique.suggestions?.length ? (
            <div className="autoTuneCritiqueListBlock">
              <span>{t('autoTune.suggestionsTitle', '改进建议')}</span>
              <ul>
                {latestCritique.suggestions.map((suggestion, idx) => (
                  <li key={`${idx}-${suggestion}`}>{suggestion}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {isImageEditStrategy && latestCritique?.editInstruction ? (
        <div className="autoTuneTunedPromptWrap">
          <div className="autoTuneTunedPromptHead">
            <span>{t('autoTune.editInstructionLabel', '局部修图指令')}</span>
          </div>
          <p className="autoTuneEditBox">{latestCritique.editInstruction}</p>
        </div>
      ) : null}

      {(latestCritique?.tunedPrompt || bestRound?.imageUrl) ? (
        <div className="autoTuneTunedPromptWrap">
          {latestCritique?.tunedPrompt ? (
            <>
              <div className="autoTuneTunedPromptHead">
                <span>{t('autoTune.tunedPromptLabel', '调优后提示词')}</span>
              </div>
              <p className="autoTuneTunedPromptBox">
                {diffParts ? diffParts.map((part, idx) => (
                  part.type === 'added'
                    ? <ins key={idx} className="autoTuneDiffAdd">{part.text}</ins>
                    : part.type === 'removed'
                      ? <del key={idx} className="autoTuneDiffDel">{part.text}</del>
                      : <span key={idx}>{part.text}</span>
                )) : latestCritique.tunedPrompt}
              </p>
            </>
          ) : null}
          <div className="autoTuneCritiqueActions">
            {bestRound?.imageUrl && history.length > 1 ? (
              <button
                type="button"
                className="autoTuneActionBtn"
                onClick={() => adoptRoundResult?.(
                  Number(latestCritique?.round) !== Number(bestRound.round) && latestCritique?.imageUrl
                    ? latestCritique
                    : bestRound
                )}
              >
                <Award size={13} />
                <span>
                  {Number(latestCritique?.round) !== Number(bestRound.round) && latestCritique?.imageUrl
                    ? t('autoTune.adoptRoundResult', '选中 R{round} 成片', { round: latestCritique.round })
                    : t('autoTune.adoptBestResult', '采用最佳成片 (R{round})', { round: bestRound.round })}
                </span>
              </button>
            ) : null}
            {latestCritique?.tunedPrompt ? (
              <>
                <button
                  type="button"
                  className="autoTuneActionBtn"
                  onClick={() => applyLatestTunedPrompt?.(false)}
                >
                  <span>{t('autoTune.applyPrompt', '采纳优化提示词')}</span>
                </button>
                <button
                  type="button"
                  className="autoTuneActionBtn isPrimary"
                  onClick={() => applyLatestTunedPrompt?.(true)}
                >
                  <Play size={13} />
                  <span>{t('autoTune.applyAndRun', '采纳并重生成')}</span>
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
});

export default AutoTuneCritiqueCard;
