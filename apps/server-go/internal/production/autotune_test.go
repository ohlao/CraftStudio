package production

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func makeTinyTestPNG(t *testing.T, r, g, b uint8) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 4, 4))
	c := color.RGBA{R: r, G: g, B: b, A: 255}
	for y := 0; y < 4; y++ {
		for x := 0; x < 4; x++ {
			img.Set(x, y, c)
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}

func newLocalAutoTuneTestServer(t *testing.T) (*Server, string) {
	t.Helper()
	cfg := newHardeningTestConfig(t)
	cfg.AuthMode = "local"
	cfg.AllowPrivateProviderURLs = true
	cfg.LocalWorkspaceToken = "local-test-token"
	cfg.JobTimeout = 15 * time.Second
	srv := NewServer(cfg)
	if srv.StartupError() != nil {
		t.Fatalf("NewServer startup error: %v", srv.StartupError())
	}
	t.Cleanup(func() { _ = srv.Close() })
	return srv, cfg.DataDir
}

func pollAutoTuneUntilDone(t *testing.T, srv *Server, token, runID string, timeout time.Duration) map[string]any {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		rr := doReq(t, srv, http.MethodGet, "/studio-api/auto-tune/runs/"+runID, token, nil)
		if rr.Code != http.StatusOK {
			t.Fatalf("GET run failed: %d %s", rr.Code, rr.Body.String())
		}
		m := decodeMap(t, rr)
		run, _ := m["run"].(map[string]any)
		st := strField(run, "status")
		if st != "running" && st != "queued" {
			return run
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for auto-tune run %s", runID)
	return nil
}

func TestNormalizeCritiqueHardDefectGate(t *testing.T) {
	raw := `{"passed":true,"score":95,"criticalDefects":["Misspelled headline text"],"strategy":"image-edit","editInstruction":"Fix headline spelling","verdict":"Good layout, bad text","issues":["Small typo"],"tunedPrompt":"fixed prompt"}`
	res := normalizeCritiqueResult(raw, "fallback", 85)
	if res["passed"] != false {
		t.Fatalf("expected Hard Defect Gate to force passed=false, got %+v", res)
	}
	if res["defectBlocked"] != true {
		t.Fatalf("expected defectBlocked=true, got %+v", res)
	}
	if score := intField(res, "score", 0); score > 70 {
		t.Fatalf("expected Hard Defect Gate to cap score <= 70, got %d", score)
	}
	if strField(res, "strategy") != "image-edit" {
		t.Fatalf("expected strategy=image-edit, got %q", strField(res, "strategy"))
	}
}

func TestAutoTuneServerLoop_HardDefectTriggersImageEditAndConverges(t *testing.T) {
	srv, dataDir := newLocalAutoTuneTestServer(t)
	pngB64 := base64.StdEncoding.EncodeToString(makeTinyTestPNG(t, 20, 120, 220))
	secretKey := "sk-super-secret-autotune-key-99999"

	var mu sync.Mutex
	genCalls := 0
	editCalls := 0
	critiqueCalls := 0
	sawHistoryInR2 := false
	sawEditPrompt := ""

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/images/generations":
			mu.Lock()
			genCalls++
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": []map[string]any{{"b64_json": pngB64}},
			})
		case "/v1/images/edits":
			if err := r.ParseMultipartForm(10 << 20); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			mu.Lock()
			editCalls++
			sawEditPrompt = r.FormValue("prompt")
			mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"data": []map[string]any{{"b64_json": pngB64}},
			})
		case "/v1/chat/completions":
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			rawReq, _ := json.Marshal(body)
			mu.Lock()
			critiqueCalls++
			c := critiqueCalls
			if c >= 2 && strings.Contains(string(rawReq), "R1: score=70") {
				sawHistoryInR2 = true
			}
			mu.Unlock()

			var content string
			if c == 1 {
				// Inflated VLM score with a fatal defect -> Hard Defect Gate blocks pass and branches to image-edit!
				content = `{"passed":true,"score":92,"criticalDefects":["Six fingers on left hand"],"strategy":"image-edit","editInstruction":"Fix the left hand to have five natural fingers while keeping composition intact","verdict":"Composition strong but left hand has extra finger","issues":["Extra finger"],"tunedPrompt":"refined portrait with natural five-finger hand"}`
			} else {
				content = `{"passed":true,"score":93,"criticalDefects":[],"strategy":"keep-best","editInstruction":"","verdict":"Clean hand anatomy and crisp lighting","issues":[],"tunedPrompt":"refined portrait"}`
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"choices": []map[string]any{{"message": map[string]any{"content": content}}},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()

	// Verify /studio-api/agent/context advertises autoTuneRuns.
	rrCtx := doReq(t, srv, http.MethodGet, "/studio-api/agent/context", "local-test-token", nil)
	if rrCtx.Code != http.StatusOK {
		t.Fatalf("expected 200 context, got %d", rrCtx.Code)
	}
	ctxMap := decodeMap(t, rrCtx)
	endpoints, _ := ctxMap["endpoints"].(map[string]any)
	if strField(endpoints, "autoTuneRuns") != "/studio-api/auto-tune/runs" {
		t.Fatalf("expected autoTuneRuns endpoint advertised, got %+v", endpoints)
	}

	rrStart := doReq(t, srv, http.MethodPost, "/studio-api/auto-tune/runs", "local-test-token", map[string]any{
		"sessionId":      "sess-at-1",
		"prompt":         "editorial studio portrait holding a ceramic cup",
		"model":          "gpt-image-1",
		"apiKey":         secretKey,
		"gatewayBaseUrl": upstream.URL + "/v1",
		"maxRounds":      4,
		"targetScore":    85,
		"allowImageEdit": true,
		"stopOnPlateau":  true,
		"language":       "en",
	})
	if rrStart.Code != http.StatusAccepted {
		t.Fatalf("expected 202 starting run, got %d %s", rrStart.Code, rrStart.Body.String())
	}
	startResp := decodeMap(t, rrStart)
	runObj, _ := startResp["run"].(map[string]any)
	runID := strField(runObj, "id")
	if !autoTuneRunIDPattern.MatchString(runID) {
		t.Fatalf("unexpected run ID %q", runID)
	}

	finalRun := pollAutoTuneUntilDone(t, srv, "local-test-token", runID, 8*time.Second)
	if strField(finalRun, "status") != "converged" || strField(finalRun, "stopReason") != "target_reached" {
		t.Fatalf("expected converged/target_reached, got %+v", finalRun)
	}
	if intField(finalRun, "bestRound", 0) != 2 || intField(finalRun, "bestScore", 0) != 93 {
		t.Fatalf("expected bestRound=2 bestScore=93, got %+v", finalRun)
	}

	mu.Lock()
	defer mu.Unlock()
	if genCalls != 1 || editCalls != 1 || critiqueCalls != 2 {
		t.Fatalf("expected genCalls=1 editCalls=1 critiqueCalls=2, got gen=%d edit=%d critique=%d", genCalls, editCalls, critiqueCalls)
	}
	if !strings.Contains(sawEditPrompt, "five natural fingers") {
		t.Fatalf("expected R2 edit call to use editInstruction, got %q", sawEditPrompt)
	}
	if !sawHistoryInR2 {
		t.Fatalf("expected R2 critique prompt to include R1 history summary")
	}

	// Verify persisted auto-tune-runs.json exists and contains ZERO secrets anywhere under dataDir.
	foundRunsFile := false
	_ = filepath.Walk(dataDir, func(p string, info os.FileInfo, walkErr error) error {
		if walkErr != nil || info == nil || info.IsDir() {
			return nil
		}
		if filepath.Base(p) == autoTuneRunsFileName {
			foundRunsFile = true
		}
		if rawDisk, rErr := os.ReadFile(p); rErr == nil && strings.Contains(string(rawDisk), secretKey) {
			t.Fatalf("SECURITY FAILURE: API key leaked into %s", p)
		}
		return nil
	})
	if !foundRunsFile {
		t.Fatalf("expected %s to be persisted under %s", autoTuneRunsFileName, dataDir)
	}
}

func TestAutoTuneServerLoop_PlateauEarlyStopAndBestOfN(t *testing.T) {
	srv, _ := newLocalAutoTuneTestServer(t)
	pngB64 := base64.StdEncoding.EncodeToString(makeTinyTestPNG(t, 90, 90, 90))
	scores := []int{82, 81, 80, 79, 79}
	var mu sync.Mutex
	critIdx := 0

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/v1/images/generations" {
			_ = json.NewEncoder(w).Encode(map[string]any{"data": []map[string]any{{"b64_json": pngB64}}})
			return
		}
		if r.URL.Path == "/v1/chat/completions" {
			mu.Lock()
			s := scores[min(critIdx, len(scores)-1)]
			critIdx++
			mu.Unlock()
			content := fmt.Sprintf(`{"passed":false,"score":%d,"criticalDefects":[],"strategy":"reroll","verdict":"Still flat","issues":["Needs contrast"],"tunedPrompt":"better lighting"}`, s)
			_ = json.NewEncoder(w).Encode(map[string]any{"choices": []map[string]any{{"message": map[string]any{"content": content}}}})
			return
		}
		http.NotFound(w, r)
	}))
	defer upstream.Close()

	rr := doReq(t, srv, http.MethodPost, "/studio-api/auto-tune/runs", "local-test-token", map[string]any{
		"sessionId":      "sess-plateau",
		"prompt":         "architectural concrete courtyard",
		"model":          "gpt-image-1",
		"apiKey":         "sk-test-plateau",
		"gatewayBaseUrl": upstream.URL + "/v1",
		"maxRounds":      6,
		"targetScore":    92,
		"allowImageEdit": false,
		"stopOnPlateau":  true,
	})
	if rr.Code != http.StatusAccepted {
		t.Fatalf("expected 202, got %d %s", rr.Code, rr.Body.String())
	}
	runID := strField(decodeMap(t, rr)["run"].(map[string]any), "id")
	finalRun := pollAutoTuneUntilDone(t, srv, "local-test-token", runID, 8*time.Second)

	if strField(finalRun, "status") != "stopped" || strField(finalRun, "stopReason") != "plateau" {
		t.Fatalf("expected stopped/plateau, got %+v", finalRun)
	}
	if intField(finalRun, "round", 0) != 3 {
		t.Fatalf("expected early stop at round 3, got round=%d", intField(finalRun, "round", 0))
	}
	if intField(finalRun, "bestRound", 0) != 1 || intField(finalRun, "bestScore", 0) != 82 {
		t.Fatalf("expected bestRound=1 bestScore=82, got %+v", finalRun)
	}
}

func TestAutoTuneServerLoop_CancelAndGuestIsolation(t *testing.T) {
	srv, _ := newLocalAutoTuneTestServer(t)
	unblock := make(chan struct{})
	started := make(chan struct{}, 1)

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case started <- struct{}{}:
		default:
		}
		select {
		case <-r.Context().Done():
			return
		case <-unblock:
		}
		http.Error(w, "unblocked", http.StatusInternalServerError)
	}))
	defer func() {
		close(unblock)
		upstream.Close()
	}()

	rr := doReq(t, srv, http.MethodPost, "/studio-api/auto-tune/runs", "local-test-token", map[string]any{
		"sessionId":      "sess-cancel",
		"prompt":         "slow generation test",
		"model":          "gpt-image-1",
		"apiKey":         "sk-test-cancel",
		"gatewayBaseUrl": upstream.URL + "/v1",
		"maxRounds":      3,
	})
	if rr.Code != http.StatusAccepted {
		t.Fatalf("expected 202, got %d %s", rr.Code, rr.Body.String())
	}
	runID := strField(decodeMap(t, rr)["run"].(map[string]any), "id")
	select {
	case <-started:
	case <-time.After(3 * time.Second):
		t.Fatal("upstream never received round 1 request")
	}

	rrCancel := doReq(t, srv, http.MethodPost, "/studio-api/auto-tune/runs/"+runID+"/cancel", "local-test-token", nil)
	if rrCancel.Code != http.StatusOK {
		t.Fatalf("expected 200 on cancel, got %d %s", rrCancel.Code, rrCancel.Body.String())
	}
	cancelledRun := decodeMap(t, rrCancel)["run"].(map[string]any)
	if strField(cancelledRun, "status") != "cancelled" {
		t.Fatalf("expected status=cancelled, got %+v", cancelledRun)
	}
}

func TestAutoTuneGuestBYOKIsolation(t *testing.T) {
	cfg := newHardeningTestConfig(t)
	cfg.AllowPrivateProviderURLs = true
	srv := NewServer(cfg)
	if srv.StartupError() != nil {
		t.Fatalf("NewServer startup error: %v", srv.StartupError())
	}
	t.Cleanup(func() { _ = srv.Close() })

	pngB64 := base64.StdEncoding.EncodeToString(makeTinyTestPNG(t, 40, 180, 100))
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/v1/images/generations" {
			_ = json.NewEncoder(w).Encode(map[string]any{"data": []map[string]any{{"b64_json": pngB64}}})
			return
		}
		if r.URL.Path == "/v1/chat/completions" {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"choices": []map[string]any{{"message": map[string]any{"content": `{"passed":true,"score":94,"criticalDefects":[],"strategy":"keep-best","verdict":"Clean","issues":[],"tunedPrompt":"clean"}`}}},
			})
			return
		}
		http.NotFound(w, r)
	}))
	defer upstream.Close()

	guestReq := func(method, path, guestID string, body any) *httptest.ResponseRecorder {
		var rBody bytes.Buffer
		if body != nil {
			_ = json.NewEncoder(&rBody).Encode(body)
		}
		req := httptest.NewRequest(method, path, &rBody)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Studio-Guest-Id", guestID)
		rr := httptest.NewRecorder()
		srv.ServeHTTP(rr, req)
		return rr
	}

	guestA := "guest-autotune-alpha-123456"
	guestB := "guest-autotune-bravo-654321"
	rrStart := guestReq(http.MethodPost, "/studio-api/auto-tune/runs", guestA, map[string]any{
		"sessionId":      "guest-sess",
		"prompt":         "minimalist ceramic vase",
		"model":          "gpt-image-1",
		"apiKeySource":   "manual",
		"apiKey":         "sk-guest-a-secret",
		"gatewayBaseUrl": upstream.URL + "/v1",
		"maxRounds":      2,
	})
	if rrStart.Code != http.StatusAccepted {
		t.Fatalf("expected 202 for guestA start, got %d %s", rrStart.Code, rrStart.Body.String())
	}
	runID := strField(decodeMap(t, rrStart)["run"].(map[string]any), "id")

	// Wait for guestA run to finish.
	deadline := time.Now().Add(6 * time.Second)
	for time.Now().Before(deadline) {
		rrPoll := guestReq(http.MethodGet, "/studio-api/auto-tune/runs/"+runID, guestA, nil)
		if rrPoll.Code == http.StatusOK {
			st := strField(decodeMap(t, rrPoll)["run"].(map[string]any), "status")
			if st == "converged" {
				break
			}
		}
		time.Sleep(25 * time.Millisecond)
	}

	// Guest B MUST NOT see Guest A's run.
	rrBGet := guestReq(http.MethodGet, "/studio-api/auto-tune/runs/"+runID, guestB, nil)
	if rrBGet.Code != http.StatusNotFound {
		t.Fatalf("expected 404 isolation for guestB reading guestA run, got %d %s", rrBGet.Code, rrBGet.Body.String())
	}
	rrBList := guestReq(http.MethodGet, "/studio-api/auto-tune/runs", guestB, nil)
	if rrBList.Code != http.StatusOK {
		t.Fatalf("expected 200 for guestB list, got %d", rrBList.Code)
	}
	bRuns, _ := decodeMap(t, rrBList)["runs"].([]any)
	if len(bRuns) != 0 {
		t.Fatalf("expected guestB runs list empty, got %d", len(bRuns))
	}
}
