package production

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/margetrp-hub/image-agent-studio/apps/server-go/internal/netguard"
)

const (
	autoTuneRunsFileName    = "auto-tune-runs.json"
	autoTuneRunsPerUserMax  = 24
	autoTuneMaxActiveGlobal = 64
	autoTuneMaxActiveUser   = 4
)

var autoTuneRunIDPattern = regexp.MustCompile(`^at-[A-Za-z0-9_-]{8,96}$`)

type autoTuneRuntime struct {
	GenBody        map[string]any
	GenRT          jobRuntime
	CritiqueRT     jobRuntime
	CritiqueModel  string
	InitialPrompt  string
	Requirements   string
	Language       string
	MaxRounds      int
	TargetScore    int
	AllowImageEdit bool
	StopOnPlateau  bool
	AutoApplyQual  bool
	InitialCount   int
}

type AutoTuneManager struct {
	server *Server

	mu            sync.Mutex
	activeCancels map[string]context.CancelFunc
	activeByUser  map[string]int
	shutdownCh    chan struct{}
	closed        bool
	wg            sync.WaitGroup
}

func NewAutoTuneManager(s *Server) *AutoTuneManager {
	return &AutoTuneManager{
		server:        s,
		activeCancels: make(map[string]context.CancelFunc),
		activeByUser:  make(map[string]int),
		shutdownCh:    make(chan struct{}),
	}
}

func (m *AutoTuneManager) BeginShutdown() {
	if m == nil {
		return
	}
	m.mu.Lock()
	if !m.closed {
		m.closed = true
		close(m.shutdownCh)
	}
	cancels := make([]context.CancelFunc, 0, len(m.activeCancels))
	for _, cancel := range m.activeCancels {
		if cancel != nil {
			cancels = append(cancels, cancel)
		}
	}
	m.mu.Unlock()
	for _, cancel := range cancels {
		cancel()
	}
}

func (m *AutoTuneManager) Close() {
	if m == nil {
		return
	}
	m.BeginShutdown()
	done := make(chan struct{})
	go func() {
		m.wg.Wait()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(6 * time.Second):
		slog.Warn("auto-tune workers timed out waiting to flush during shutdown")
	}
}

func (m *AutoTuneManager) RecoverInterruptedRuns() {
	if m == nil || m.server == nil || m.server.store == nil {
		return
	}
	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	for _, sub := range []string{"users", "guest-sessions"} {
		root := filepath.Join(m.server.cfg.DataDir, sub)
		entries, err := os.ReadDir(root)
		if err != nil {
			continue
		}
		for _, entry := range entries {
			if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") {
				continue
			}
			userDir := filepath.Join(root, entry.Name())
			lockKey := entry.Name()
			if sub == "guest-sessions" {
				lockKey = "guest:" + entry.Name()
			}
			unlock := m.server.store.userLocks.Acquire(lockKey)
			runs, readErr := m.server.store.ReadAutoTuneRuns(userDir)
			if readErr == nil && len(runs) > 0 {
				changed := false
				for _, run := range runs {
					if isAutoTuneActiveStatus(strField(run, "status")) {
						run["status"] = "stopped"
						run["phase"] = "stopped"
						run["stopReason"] = "interrupted_by_restart"
						run["updatedAt"] = nowISO
						run["completedAt"] = nowISO
						changed = true
					}
				}
				if changed {
					_ = m.server.store.WriteAutoTuneRuns(userDir, runs)
				}
			}
			unlock()
		}
	}
}

func isAutoTuneActiveStatus(status string) bool {
	s := strings.ToLower(strings.TrimSpace(status))
	return s == "queued" || s == "running"
}

func (u *UserStore) ReadAutoTuneRuns(userDir string) ([]map[string]any, error) {
	runs, err := u.readJSONArray(filepath.Join(userDir, autoTuneRunsFileName))
	if err != nil {
		return nil, err
	}
	if runs == nil {
		return []map[string]any{}, nil
	}
	return runs, nil
}

func (u *UserStore) WriteAutoTuneRuns(userDir string, runs []map[string]any) error {
	if err := u.EnsureUserDirs(userDir); err != nil {
		return err
	}
	if runs == nil {
		runs = []map[string]any{}
	}
	if len(runs) > autoTuneRunsPerUserMax {
		kept := make([]map[string]any, 0, autoTuneRunsPerUserMax)
		var inactive []map[string]any
		for _, r := range runs {
			if isAutoTuneActiveStatus(strField(r, "status")) {
				kept = append(kept, r)
			} else {
				inactive = append(inactive, r)
			}
		}
		slots := max(0, autoTuneRunsPerUserMax-len(kept))
		if len(inactive) > slots {
			inactive = inactive[:slots]
		}
		runs = append(kept, inactive...)
	}
	return atomicWriteJSON(filepath.Join(userDir, autoTuneRunsFileName), runs)
}

func (s *Server) handleAutoTuneRoute(w http.ResponseWriter, r *http.Request, parts []string, auth AuthContext) (bool, error) {
	if len(parts) < 3 || parts[1] != "auto-tune" || parts[2] != "runs" {
		return false, nil
	}
	// GET /studio-api/auto-tune/runs
	if len(parts) == 3 && r.Method == http.MethodGet {
		sid := limitText(r.URL.Query().Get("sessionId"), 120)
		unlock := s.store.userLocks.Acquire(auth.UserKey)
		runs, err := s.store.ReadAutoTuneRuns(auth.UserDir)
		unlock()
		if err != nil {
			return true, err
		}
		out := make([]map[string]any, 0, len(runs))
		for _, run := range runs {
			if sid == "" || strField(run, "sessionId") == sid {
				out = append(out, run)
			}
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "runs": out})
		return true, nil
	}

	// POST /studio-api/auto-tune/runs
	if len(parts) == 3 && r.Method == http.MethodPost {
		body, err := s.readJSONBody(r, s.cfg.MaxBodyBytes)
		if err != nil {
			return true, err
		}
		run, rt, err := s.buildAutoTuneRunAndRuntime(body, auth)
		if err != nil {
			return true, err
		}
		if err := s.autoTune.Start(auth, run, rt); err != nil {
			return true, err
		}
		writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "run": run})
		return true, nil
	}

	// /studio-api/auto-tune/runs/{id}
	if len(parts) == 4 {
		runID := strings.TrimSpace(parts[3])
		if !autoTuneRunIDPattern.MatchString(runID) {
			return true, errAPI(http.StatusBadRequest, "AUTO_TUNE_RUN_ID_INVALID", "")
		}
		switch r.Method {
		case http.MethodGet:
			unlock := s.store.userLocks.Acquire(auth.UserKey)
			runs, err := s.store.ReadAutoTuneRuns(auth.UserDir)
			unlock()
			if err != nil {
				return true, err
			}
			for _, run := range runs {
				if strField(run, "id") == runID {
					writeJSON(w, http.StatusOK, map[string]any{"ok": true, "run": run})
					return true, nil
				}
			}
			return true, errAPI(http.StatusNotFound, "AUTO_TUNE_RUN_NOT_FOUND", "")
		case http.MethodDelete:
			if err := s.autoTune.Delete(auth, runID); err != nil {
				return true, err
			}
			writeJSON(w, http.StatusOK, map[string]any{"ok": true})
			return true, nil
		}
	}

	// POST /studio-api/auto-tune/runs/{id}/cancel
	if len(parts) == 5 && parts[4] == "cancel" && r.Method == http.MethodPost {
		runID := strings.TrimSpace(parts[3])
		if !autoTuneRunIDPattern.MatchString(runID) {
			return true, errAPI(http.StatusBadRequest, "AUTO_TUNE_RUN_ID_INVALID", "")
		}
		run, err := s.autoTune.Cancel(auth, runID)
		if err != nil {
			return true, err
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "run": run})
		return true, nil
	}

	return false, nil
}

func (s *Server) resolveCritiqueRuntime(body map[string]any, fallbackGenRT jobRuntime, auth AuthContext) (jobRuntime, string, error) {
	critObj, _ := body["critique"].(map[string]any)
	if critObj == nil {
		critObj = map[string]any{}
	}
	critSource := firstNonEmpty(strField(critObj, "apiKeySource"), strField(body, "critiqueApiKeySource"))
	if critSource == "platform" {
		return jobRuntime{}, "", errAPI(http.StatusBadRequest, "PLATFORM_PROMPT_NOT_SUPPORTED", "")
	}

	// If explicit critique provider fields are supplied, resolve them cleanly; otherwise reuse generation runtime when non-platform.
	hasExplicitCritique := critSource != "" ||
		strField(critObj, "apiKey") != "" ||
		strField(critObj, "providerConnectionId") != "" ||
		strField(critObj, "providerProfileId") != "" ||
		strField(critObj, "gatewayBaseUrl") != ""

	var rt jobRuntime
	var err error
	if hasExplicitCritique {
		if s.cfg.AuthMode == "standalone" {
			rt, err = s.resolveStandaloneProvider(map[string]any{
				"apiKeySource":         critSource,
				"providerConnectionId": strField(critObj, "providerConnectionId"),
				"providerProfileId":    strField(critObj, "providerProfileId"),
				"providerType":         firstNonEmpty(strField(critObj, "providerType"), strField(critObj, "providerId")),
				"apiKey":               strField(critObj, "apiKey"),
				"gatewayBaseUrl":       strField(critObj, "gatewayBaseUrl"),
				"model":                strField(critObj, "model"),
			}, auth)
			if err != nil {
				return jobRuntime{}, "", err
			}
		} else {
			pType := s.gatewayRuntimeType(firstNonEmpty(strField(critObj, "providerType"), strField(critObj, "providerId")))
			rt = jobRuntime{
				APIKey:         firstNonEmpty(strField(critObj, "apiKey"), fallbackGenRT.APIKey),
				APIKeySource:   critSource,
				GatewayBaseURL: s.resolveGatewayBase(firstNonEmpty(strField(critObj, "gatewayBaseUrl"), fallbackGenRT.GatewayBaseURL), pType),
				ProviderType:   pType,
			}
		}
	} else {
		if fallbackGenRT.APIKeySource == "platform" {
			return jobRuntime{}, "", errAPI(http.StatusBadRequest, "PLATFORM_PROMPT_NOT_SUPPORTED", "")
		}
		rt = fallbackGenRT
	}

	if rt.APIKey == "" {
		return jobRuntime{}, "", errAPI(http.StatusBadRequest, "GENERATION_JOB_API_KEY_REQUIRED", "")
	}
	if err := netguard.ValidateOutboundURL(rt.GatewayBaseURL, s.cfg.AllowPrivateProviderURLs, false); err != nil {
		return jobRuntime{}, "", errAPI(http.StatusBadRequest, "INVALID_PROVIDER_URL", "")
	}

	reqModel := firstNonEmpty(strField(critObj, "model"), strField(body, "critiqueModel"))
	source := firstNonEmpty(rt.APIKeySource, critSource)
	var chatModel string
	if source == "manual" {
		chatModel = firstNonEmpty(reqModel, s.cfg.ProviderChatModel, "gpt-4o-mini")
	} else {
		chatModel = firstNonEmpty(s.cfg.ProviderChatModel, reqModel, "gpt-4o-mini")
	}
	return rt, chatModel, nil
}

func (s *Server) buildAutoTuneRunAndRuntime(body map[string]any, auth AuthContext) (map[string]any, autoTuneRuntime, error) {
	prompt := multilineLimit(body["prompt"], PromptMaxLength)
	if prompt == "" {
		if reqMap, ok := body["request"].(map[string]any); ok {
			prompt = multilineLimit(reqMap["prompt"], PromptMaxLength)
		}
	}
	if prompt == "" {
		return nil, autoTuneRuntime{}, errAPI(http.StatusBadRequest, "PROMPT_REQUIRED", "")
	}
	if strings.EqualFold(strField(body, "mode"), "video") {
		return nil, autoTuneRuntime{}, errAPI(http.StatusBadRequest, "AUTO_TUNE_VIDEO_UNSUPPORTED", "")
	}

	maxRounds := intField(body, "maxRounds", 3)
	if maxRounds < 1 {
		maxRounds = 1
	} else if maxRounds > 8 {
		maxRounds = 8
	}
	targetScore := intField(body, "targetScore", 85)
	if targetScore < 50 {
		targetScore = 50
	} else if targetScore > 100 {
		targetScore = 100
	}
	initialCount := intField(body, "initialCandidates", 1)
	if initialCount != 1 && initialCount != 2 && initialCount != 4 {
		initialCount = 1
	}
	allowImageEdit := true
	if v, ok := body["allowImageEdit"].(bool); ok {
		allowImageEdit = v
	}
	stopOnPlateau := true
	if v, ok := body["stopOnPlateau"].(bool); ok {
		stopOnPlateau = v
	}
	autoApplyQuality := true
	if v, ok := body["autoApplyQuality"].(bool); ok {
		autoApplyQuality = v
	}
	requirements := multilineLimit(body["requirements"], 2000)
	lang := strings.ToLower(firstNonEmpty(strField(body, "language"), "zh"))

	// Build sanitized generation template without leaking secrets into persisted JSON.
	genBody := make(map[string]any, len(body))
	for k, v := range body {
		genBody[k] = v
	}
	genBody["prompt"] = prompt
	genBody["mode"] = firstNonEmpty(strField(body, "mode"), "image")
	genBody["count"] = initialCount
	genBody["n"] = initialCount

	sampleJob, genRT, err := s.buildJobAndRuntime(genBody, auth)
	if err != nil {
		return nil, autoTuneRuntime{}, err
	}
	if err := netguard.ValidateOutboundURL(genRT.GatewayBaseURL, s.cfg.AllowPrivateProviderURLs, false); err != nil {
		return nil, autoTuneRuntime{}, errAPI(http.StatusBadRequest, "INVALID_PROVIDER_URL", "")
	}

	critRT, critModel, err := s.resolveCritiqueRuntime(body, genRT, auth)
	if err != nil {
		return nil, autoTuneRuntime{}, err
	}

	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	runID := "at-" + newUUIDStr()
	sessionID := limitText(firstNonEmpty(strField(body, "sessionId"), strField(sampleJob, "sessionId")), 120)

	run := map[string]any{
		"id":                runID,
		"sessionId":         sessionID,
		"status":            "running",
		"phase":             "generating",
		"stopReason":        "",
		"createdAt":         nowISO,
		"updatedAt":         nowISO,
		"completedAt":       "",
		"originalPrompt":    prompt,
		"currentPrompt":     prompt,
		"requirements":      requirements,
		"model":             strField(sampleJob, "model"),
		"critiqueModel":     critModel,
		"aspectRatio":       strField(sampleJob, "aspectRatio"),
		"size":              strField(sampleJob, "size"),
		"quality":           strField(sampleJob, "quality"),
		"resolutionTier":    strField(sampleJob, "resolutionTier"),
		"outputFormat":      strField(sampleJob, "outputFormat"),
		"moderation":        strField(sampleJob, "moderation"),
		"language":          lang,
		"maxRounds":         maxRounds,
		"targetScore":       targetScore,
		"allowImageEdit":    allowImageEdit,
		"stopOnPlateau":     stopOnPlateau,
		"autoApplyQuality":  autoApplyQuality,
		"initialCandidates": initialCount,
		"round":             1,
		"bestRound":         0,
		"bestScore":         0,
		"bestImageUrl":      "",
		"visionFallback":    false,
		"rounds":            []map[string]any{},
		"error":             nil,
	}

	rt := autoTuneRuntime{
		GenBody:        genBody,
		GenRT:          genRT,
		CritiqueRT:     critRT,
		CritiqueModel:  critModel,
		InitialPrompt:  prompt,
		Requirements:   requirements,
		Language:       lang,
		MaxRounds:      maxRounds,
		TargetScore:    targetScore,
		AllowImageEdit: allowImageEdit,
		StopOnPlateau:  stopOnPlateau,
		AutoApplyQual:  autoApplyQuality,
		InitialCount:   initialCount,
	}
	return run, rt, nil
}

func (m *AutoTuneManager) Start(auth AuthContext, run map[string]any, rt autoTuneRuntime) error {
	runID := strField(run, "id")
	rtKey := auth.UserKey + ":" + runID

	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return errAPI(http.StatusServiceUnavailable, "SERVER_SHUTTING_DOWN", "")
	}
	if len(m.activeCancels) >= autoTuneMaxActiveGlobal || m.activeByUser[auth.UserKey] >= autoTuneMaxActiveUser {
		m.mu.Unlock()
		return errAPI(http.StatusTooManyRequests, "AUTO_TUNE_CONCURRENCY_LIMIT", "")
	}
	timeout := m.server.cfg.JobTimeout * time.Duration(rt.MaxRounds+1)
	if timeout < 10*time.Minute {
		timeout = 10 * time.Minute
	}
	if timeout > 30*time.Minute {
		timeout = 30 * time.Minute
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	m.activeCancels[rtKey] = cancel
	m.activeByUser[auth.UserKey]++
	m.wg.Add(1)
	m.mu.Unlock()

	unlock := m.server.store.userLocks.Acquire(auth.UserKey)
	runs, readErr := m.server.store.ReadAutoTuneRuns(auth.UserDir)
	if readErr != nil {
		runs = []map[string]any{}
	}
	nextRuns := append([]map[string]any{cloneJSONMap(run)}, runs...)
	writeErr := m.server.store.WriteAutoTuneRuns(auth.UserDir, nextRuns)
	unlock()
	if writeErr != nil {
		cancel()
		m.mu.Lock()
		delete(m.activeCancels, rtKey)
		if m.activeByUser[auth.UserKey] > 0 {
			m.activeByUser[auth.UserKey]--
		}
		m.mu.Unlock()
		m.wg.Done()
		return writeErr
	}

	m.server.gen.emitStreamEvent(auth.UserKey, "auto_tune", run)

	go func() {
		defer func() {
			cancel()
			m.mu.Lock()
			delete(m.activeCancels, rtKey)
			if m.activeByUser[auth.UserKey] > 0 {
				m.activeByUser[auth.UserKey]--
				if m.activeByUser[auth.UserKey] == 0 {
					delete(m.activeByUser, auth.UserKey)
				}
			}
			m.mu.Unlock()
			m.wg.Done()
		}()
		m.runLoop(ctx, auth, runID, rt)
	}()
	return nil
}

func (m *AutoTuneManager) Cancel(auth AuthContext, runID string) (map[string]any, error) {
	rtKey := auth.UserKey + ":" + runID
	m.mu.Lock()
	cancel := m.activeCancels[rtKey]
	m.mu.Unlock()
	if cancel != nil {
		cancel()
	}

	unlock := m.server.store.userLocks.Acquire(auth.UserKey)
	defer unlock()
	runs, err := m.server.store.ReadAutoTuneRuns(auth.UserDir)
	if err != nil {
		return nil, err
	}
	for i, run := range runs {
		if strField(run, "id") == runID {
			if isAutoTuneActiveStatus(strField(run, "status")) {
				nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
				run["status"] = "cancelled"
				run["phase"] = "cancelled"
				run["stopReason"] = "cancelled"
				run["updatedAt"] = nowISO
				run["completedAt"] = nowISO
				runs[i] = run
				_ = m.server.store.WriteAutoTuneRuns(auth.UserDir, runs)
				m.server.gen.emitStreamEvent(auth.UserKey, "auto_tune", run)
			}
			return run, nil
		}
	}
	return nil, errAPI(http.StatusNotFound, "AUTO_TUNE_RUN_NOT_FOUND", "")
}

func (m *AutoTuneManager) Delete(auth AuthContext, runID string) error {
	rtKey := auth.UserKey + ":" + runID
	m.mu.Lock()
	cancel := m.activeCancels[rtKey]
	m.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	unlock := m.server.store.userLocks.Acquire(auth.UserKey)
	defer unlock()
	runs, err := m.server.store.ReadAutoTuneRuns(auth.UserDir)
	if err != nil {
		return err
	}
	filtered := make([]map[string]any, 0, len(runs))
	found := false
	for _, run := range runs {
		if strField(run, "id") == runID {
			found = true
			for r := 1; r <= 8; r++ {
				_ = m.server.store.RemoveRecordAssets(auth.UserDir, fmt.Sprintf("%s-r%d", runID, r))
			}
			continue
		}
		filtered = append(filtered, run)
	}
	if !found {
		return errAPI(http.StatusNotFound, "AUTO_TUNE_RUN_NOT_FOUND", "")
	}
	return m.server.store.WriteAutoTuneRuns(auth.UserDir, filtered)
}

func (m *AutoTuneManager) updateRun(auth AuthContext, runID string, patch map[string]any) map[string]any {
	unlock := m.server.store.userLocks.Acquire(auth.UserKey)
	defer unlock()
	runs, err := m.server.store.ReadAutoTuneRuns(auth.UserDir)
	if err != nil {
		return nil
	}
	for i, run := range runs {
		if strField(run, "id") == runID {
			if strField(run, "status") == "cancelled" && strField(patch, "status") != "cancelled" {
				return run
			}
			for k, v := range patch {
				run[k] = v
			}
			run["updatedAt"] = time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
			runs[i] = run
			if wErr := m.server.store.WriteAutoTuneRuns(auth.UserDir, runs); wErr != nil {
				slog.Warn("failed to write auto-tune runs", "runId", runID, "error", wErr)
			}
			m.server.gen.emitStreamEvent(auth.UserKey, "auto_tune", run)
			return run
		}
	}
	return nil
}

func (m *AutoTuneManager) readStoredAssetInput(userDir, assetURL string) (parsedImageInput, string, error) {
	trimmed := strings.TrimSpace(assetURL)
	if !strings.HasPrefix(trimmed, "/studio-api/history/") {
		return parsedImageInput{}, "", fmt.Errorf("UNSUPPORTED_ASSET_URL")
	}
	parts := splitPathParts(trimmed)
	if len(parts) != 5 || parts[0] != "studio-api" || parts[1] != "history" || parts[3] != "assets" || !recordIDPattern.MatchString(parts[2]) || !assetFilePattern.MatchString(parts[4]) {
		return parsedImageInput{}, "", fmt.Errorf("INVALID_ASSET_URL")
	}
	filePath := filepath.Join(userDir, "assets", parts[2], parts[4])
	raw, err := os.ReadFile(filePath)
	if err != nil {
		return parsedImageInput{}, "", err
	}
	mime, ok := detectSupportedImageMIME(raw)
	if !ok {
		mime = "image/png"
	}
	ext := assetExt(mime)
	dataURL := fmt.Sprintf("data:%s;base64,%s", mime, base64.StdEncoding.EncodeToString(raw))
	return parsedImageInput{
		Mime:   mime,
		Buffer: raw,
		Ext:    ext,
		Name:   parts[4],
	}, dataURL, nil
}

func isRoundBetter(candidate, best map[string]any) bool {
	if best == nil {
		return true
	}
	cDefects := len(limitStringSlice(candidate["criticalDefects"], 12, 300))
	bDefects := len(limitStringSlice(best["criticalDefects"], 12, 300))
	if cDefects != bDefects {
		return cDefects < bDefects
	}
	cScore := intField(candidate, "score", 0)
	bScore := intField(best, "score", 0)
	if cScore != bScore {
		return cScore > bScore
	}
	return intField(candidate, "round", 0) >= intField(best, "round", 0)
}

func pickBestGoAutoTuneRound(rounds []map[string]any) map[string]any {
	var best map[string]any
	for _, r := range rounds {
		if isRoundBetter(r, best) {
			best = r
		}
	}
	return best
}

func isGoAutoTunePlateau(rounds []map[string]any) bool {
	if len(rounds) < 3 {
		return false
	}
	recent := rounds[len(rounds)-3:]
	for i := 1; i < len(recent); i++ {
		prev := recent[i-1]
		curr := recent[i]
		if intField(curr, "score", 0)-intField(prev, "score", 0) >= 2 {
			return false
		}
		prevDefects := len(limitStringSlice(prev["criticalDefects"], 12, 300))
		currDefects := len(limitStringSlice(curr["criticalDefects"], 12, 300))
		if currDefects < prevDefects {
			return false
		}
	}
	return true
}

func buildGoHistorySummaryForCritique(rounds []map[string]any) string {
	if len(rounds) == 0 {
		return ""
	}
	arr := make([]any, 0, len(rounds))
	for _, r := range rounds {
		arr = append(arr, r)
	}
	return formatCritiqueHistoryContext(arr)
}

func cloneJSONMap(in map[string]any) map[string]any {
	raw, err := json.Marshal(in)
	if err != nil {
		out := make(map[string]any, len(in))
		for k, v := range in {
			out[k] = v
		}
		return out
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		return in
	}
	return out
}

func (m *AutoTuneManager) runLoop(ctx context.Context, auth AuthContext, runID string, rt autoTuneRuntime) {
	currentPrompt := rt.InitialPrompt
	currentQuality := strField(rt.GenBody, "quality")
	if currentQuality == "" {
		currentQuality = "auto"
	}
	nextStrategy := "initial"
	nextSourceRound := 0
	var rounds []map[string]any
	visionFallback := false

	failRun := func(code string, err error) {
		nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
		if ctx.Err() == context.Canceled {
			m.updateRun(auth, runID, map[string]any{
				"status":      "cancelled",
				"phase":       "cancelled",
				"stopReason":  "cancelled",
				"completedAt": nowISO,
			})
			return
		}
		errMsg := ""
		if err != nil {
			errMsg = sanitizeErrorText(sanitizeErrorText(err.Error(), rt.GenRT.APIKey), rt.CritiqueRT.APIKey)
		}
		m.updateRun(auth, runID, map[string]any{
			"status":      "failed",
			"phase":       "failed",
			"stopReason":  "error",
			"completedAt": nowISO,
			"error": map[string]any{
				"code":    code,
				"message": errMsg,
			},
		})
	}

	for round := 1; round <= rt.MaxRounds; round++ {
		if ctx.Err() != nil {
			failRun("AUTO_TUNE_CANCELLED", ctx.Err())
			return
		}

		roundJobID := fmt.Sprintf("%s-r%d", runID, round)
		roundCount := 1
		if round == 1 && rt.InitialCount > 1 {
			roundCount = rt.InitialCount
		}

		roundRT := rt.GenRT
		roundMode := "image"
		roundRoute := "generations"
		var roundImages []parsedImageInput
		var roundImageDataURLs []string

		if nextStrategy == "image-edit" {
			best := pickBestGoAutoTuneRound(rounds)
			bestURL := strField(best, "imageUrl")
			if imgIn, du, readErr := m.readStoredAssetInput(auth.UserDir, bestURL); readErr == nil {
				roundMode = "edit"
				roundRoute = "edits"
				roundImages = []parsedImageInput{imgIn}
				roundImageDataURLs = []string{du}
				roundCount = 1
			} else {
				nextStrategy = "reroll"
				nextSourceRound = 0
			}
		}
		if roundMode == "image" && len(rt.GenRT.Images) > 0 {
			roundImages = rt.GenRT.Images
			roundRoute = "edits"
			for _, img := range roundImages {
				roundImageDataURLs = append(roundImageDataURLs, fmt.Sprintf("data:%s;base64,%s", img.Mime, base64.StdEncoding.EncodeToString(img.Buffer)))
			}
		}
		roundRT.Images = roundImages

		roundJob := map[string]any{
			"id":               roundJobID,
			"clientRequestId":  fmt.Sprintf("at-req-%s-r%d", runID, round),
			"mode":             roundMode,
			"route":            roundRoute,
			"model":            strField(rt.GenBody, "model"),
			"prompt":           currentPrompt,
			"generationPrompt": currentPrompt,
			"size":             firstNonEmpty(strField(rt.GenBody, "size"), "auto"),
			"quality":          currentQuality,
			"outputFormat":     firstNonEmpty(strField(rt.GenBody, "outputFormat"), "png"),
			"moderation":       firstNonEmpty(strField(rt.GenBody, "moderation"), "auto"),
			"aspectRatio":      strField(rt.GenBody, "aspectRatio"),
			"resolutionTier":   strField(rt.GenBody, "resolutionTier"),
			"negativePrompt":   multilineLimit(rt.GenBody["negativePrompt"], PromptMaxLength),
			"count":            roundCount,
		}
		plan, planErr := BuildJobInvocationPlan(roundRT.ProviderType, roundJob, roundImageDataURLs)
		if planErr != nil {
			failRun("AUTO_TUNE_PLAN_FAILED", planErr)
			return
		}
		roundRT.Plan = plan

		m.updateRun(auth, runID, map[string]any{
			"status":        "running",
			"phase":         "generating",
			"round":         round,
			"currentPrompt": currentPrompt,
			"quality":       currentQuality,
		})

		// Handle optional standalone credits reservation cleanly per round.
		var roundCost int64
		if m.server.cfg.AuthMode == "standalone" && m.server.authStore != nil && auth.User != nil {
			cost, _, _, _ := m.server.authStore.CalculateJobCost(roundMode, roundRoute, roundCount)
			if roundRT.APIKeySource == "platform" && roundRT.CostUnit > 0 {
				cost = roundRT.CostUnit * int64(roundCount)
			}
			if cost > 0 {
				if _, resErr := m.server.authStore.ReserveCredits(auth.User.ID, cost, "generation:"+roundJobID, map[string]any{
					"autoTuneRunId": runID, "round": round, "mode": roundMode, "route": roundRoute, "model": roundJob["model"],
				}, false); resErr != nil {
					failRun("INSUFFICIENT_CREDITS", resErr)
					return
				}
				roundCost = cost
			}
		}

		resultURLs, _, _, genErr := m.server.gen.executeImage(ctx, auth, roundJob, roundRT)
		if genErr != nil {
			if roundCost > 0 && m.server.authStore != nil && auth.User != nil {
				_, _ = m.server.authStore.RefundCredits(auth.User.ID, roundCost, "generation-refund:"+roundJobID, "generation:"+roundJobID, map[string]any{"autoTuneRunId": runID, "round": round})
			}
			failRun("AUTO_TUNE_GENERATION_FAILED", genErr)
			return
		}
		if roundCost > 0 && m.server.authStore != nil && auth.User != nil {
			_ = m.server.authStore.SettleGenerationCharge(auth.User.ID, roundJobID)
		}
		if len(resultURLs) == 0 {
			failRun("AUTO_TUNE_EMPTY_OUTPUT", fmt.Errorf("NO_IMAGES_RETURNED"))
			return
		}

		// Transition to critiquing phase
		m.updateRun(auth, runID, map[string]any{
			"phase": "critiquing",
			"round": round,
		})

		var candidateDataURLs []string
		for _, u := range resultURLs {
			if _, du, err := m.readStoredAssetInput(auth.UserDir, u); err == nil && du != "" {
				candidateDataURLs = append(candidateDataURLs, du)
			}
		}
		primaryDataURL := ""
		if len(candidateDataURLs) > 0 {
			primaryDataURL = candidateDataURLs[0]
		}
		paramCtx := buildPromptParamContext(roundJob)
		historyCtx := buildGoHistorySummaryForCritique(rounds)
		messages, textOnlyMessages := buildCritiqueMessagesV2(
			rt.InitialPrompt,
			currentPrompt,
			rt.Requirements,
			historyCtx,
			paramCtx,
			rt.Language,
			rt.TargetScore,
			round,
			rt.MaxRounds,
			primaryDataURL,
			candidateDataURLs,
		)

		visionUsed := primaryDataURL != ""
		payload, usedModel, critErr := m.server.postPromptChatCompletion(ctx, rt.CritiqueRT, rt.CritiqueModel, messages, 0.3)
		if critErr != nil && visionUsed && isVisionUnsupportedError(critErr) {
			visionUsed = false
			visionFallback = true
			payload, usedModel, critErr = m.server.postPromptChatCompletion(ctx, rt.CritiqueRT, usedModel, textOnlyMessages, 0.3)
		}
		if critErr != nil {
			failRun("AUTO_TUNE_CRITIQUE_FAILED", critErr)
			return
		}
		textOut := extractChatCompletionText(payload)
		if textOut == "" {
			failRun("AUTO_TUNE_CRITIQUE_EMPTY", fmt.Errorf("EMPTY_CRITIQUE"))
			return
		}

		crit := normalizeCritiqueResult(textOut, currentPrompt, rt.TargetScore)
		bestCandIdx := intField(crit, "bestCandidateIndex", 0)
		if bestCandIdx < 0 || bestCandIdx >= len(resultURLs) {
			bestCandIdx = 0
		}
		chosenURL := resultURLs[bestCandIdx]
		nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")

		roundRec := map[string]any{
			"round":              round,
			"strategyUsed":       nextStrategy,
			"sourceRound":        nextSourceRound,
			"prompt":             currentPrompt,
			"quality":            currentQuality,
			"imageUrl":           chosenURL,
			"candidateUrls":      resultURLs,
			"bestCandidateIndex": bestCandIdx,
			"score":              intField(crit, "score", 0),
			"passed":             crit["passed"] == true,
			"defectBlocked":      crit["defectBlocked"] == true,
			"criticalDefects":    crit["criticalDefects"],
			"strategy":           strField(crit, "strategy"),
			"editInstruction":    strField(crit, "editInstruction"),
			"verdict":            strField(crit, "verdict"),
			"issues":             crit["issues"],
			"strengths":          crit["strengths"],
			"suggestions":        crit["suggestions"],
			"tunedPrompt":        strField(crit, "tunedPrompt"),
			"paramPatch":         crit["paramPatch"],
			"visionUsed":         visionUsed,
			"critiqueModel":      usedModel,
			"completedAt":        nowISO,
		}
		rounds = append(rounds, roundRec)
		best := pickBestGoAutoTuneRound(rounds)

		basePatch := map[string]any{
			"round":          round,
			"rounds":         rounds,
			"bestRound":      intField(best, "round", round),
			"bestScore":      intField(best, "score", 0),
			"bestImageUrl":   strField(best, "imageUrl"),
			"visionFallback": visionFallback,
		}

		defectBlocked := crit["defectBlocked"] == true
		passed := !defectBlocked && (crit["passed"] == true || intField(crit, "score", 0) >= rt.TargetScore)
		if passed {
			basePatch["status"] = "converged"
			basePatch["phase"] = "converged"
			basePatch["stopReason"] = "target_reached"
			basePatch["completedAt"] = nowISO
			m.updateRun(auth, runID, basePatch)
			m.recordBestToHistory(auth, runID, best, rt)
			return
		}

		if round >= rt.MaxRounds {
			basePatch["status"] = "stopped"
			basePatch["phase"] = "stopped"
			basePatch["stopReason"] = "max_rounds"
			basePatch["completedAt"] = nowISO
			m.updateRun(auth, runID, basePatch)
			m.recordBestToHistory(auth, runID, best, rt)
			return
		}

		if rt.StopOnPlateau && isGoAutoTunePlateau(rounds) {
			basePatch["status"] = "stopped"
			basePatch["phase"] = "stopped"
			basePatch["stopReason"] = "plateau"
			basePatch["completedAt"] = nowISO
			m.updateRun(auth, runID, basePatch)
			m.recordBestToHistory(auth, runID, best, rt)
			return
		}

		// Decide next strategy & prompt anchored to bestRound
		critStrategy := strField(crit, "strategy")
		if rt.AllowImageEdit && critStrategy == "image-edit" && strField(best, "imageUrl") != "" {
			nextStrategy = "image-edit"
			nextSourceRound = intField(best, "round", round)
			currentPrompt = firstNonEmpty(strField(crit, "editInstruction"), strField(crit, "tunedPrompt"), currentPrompt)
		} else {
			nextStrategy = "reroll"
			nextSourceRound = 0
			currentPrompt = firstNonEmpty(strField(crit, "tunedPrompt"), currentPrompt)
		}
		if rt.AutoApplyQual {
			if pm, ok := crit["paramPatch"].(map[string]any); ok {
				if q := strings.ToLower(strings.TrimSpace(strField(pm, "quality"))); q == "low" || q == "medium" || q == "high" {
					currentQuality = q
				}
			}
		}
		basePatch["phase"] = "deciding"
		basePatch["currentPrompt"] = currentPrompt
		basePatch["quality"] = currentQuality
		m.updateRun(auth, runID, basePatch)
	}
}

func (m *AutoTuneManager) recordBestToHistory(auth AuthContext, runID string, best map[string]any, rt autoTuneRuntime) {
	if auth.IsGuest || best == nil {
		return
	}
	bestURL := strField(best, "imageUrl")
	if bestURL == "" {
		return
	}
	nowISO := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	rec := map[string]any{
		"id":         fmt.Sprintf("%s-r%d", runID, intField(best, "round", 1)),
		"mode":       "image",
		"prompt":     firstNonEmpty(strField(best, "prompt"), rt.InitialPrompt),
		"model":      strField(rt.GenBody, "model"),
		"aspect":     strField(rt.GenBody, "aspectRatio"),
		"size":       firstNonEmpty(strField(rt.GenBody, "size"), "auto"),
		"quality":    firstNonEmpty(strField(best, "quality"), "auto"),
		"resultUrls": []string{bestURL},
		"createdAt":  nowISO,
		"autoTune": map[string]any{
			"runId": runID,
			"round": intField(best, "round", 1),
			"score": intField(best, "score", 0),
		},
	}
	unlock := m.server.store.userLocks.Acquire(auth.UserKey)
	defer unlock()
	recs, _ := m.server.store.ReadRecords(auth.UserDir)
	next := make([]map[string]any, 0, len(recs)+1)
	next = append(next, rec)
	rid := strField(rec, "id")
	for _, rItem := range recs {
		if strField(rItem, "id") != rid {
			next = append(next, rItem)
		}
	}
	_ = m.server.store.WriteRecords(auth.UserDir, next)
}
