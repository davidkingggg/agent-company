package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"agent-company/magpie/internal/config"
)

func TestServerAllEndpointsEndToEnd(t *testing.T) {
	cfg := config.DefaultConfig()
	cfg.Port = 18888
	srv := NewServer(cfg)
	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()

	client := ts.Client()

	// 1. GET /api/hello
	resp, err := client.Get(ts.URL + "/api/hello")
	if err != nil {
		t.Fatalf("GET /api/hello failed: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d", resp.StatusCode)
	}
	var hello map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&hello)
	if hello["name"] != "magpie" || hello["status"] != "ok" || int(hello["port"].(float64)) != 18888 {
		t.Fatalf("unexpected /api/hello payload: %+v", hello)
	}

	// 2. GET /v1/models
	respModels, err := client.Get(ts.URL + "/v1/models")
	if err != nil {
		t.Fatalf("GET /v1/models failed: %v", err)
	}
	defer respModels.Body.Close()
	var modelsPayload struct {
		Object string      `json:"object"`
		Data   []ModelInfo `json:"data"`
	}
	_ = json.NewDecoder(respModels.Body).Decode(&modelsPayload)
	if modelsPayload.Object != "list" || len(modelsPayload.Data) < 8 {
		t.Fatalf("unexpected /v1/models payload: %+v", modelsPayload)
	}

	// 3. POST /v1/chat/completions (non-streaming, initial free pool)
	chatBody := `{
		"model": "reasoning",
		"messages": [{"role": "user", "content": "你好，请分析采供系统架构"}]
	}`
	reqChat, _ := http.NewRequest(http.MethodPost, ts.URL+"/v1/chat/completions", strings.NewReader(chatBody))
	reqChat.Header.Set("Content-Type", "application/json")
	reqChat.Header.Set("Authorization", "Bearer magpie-emp-leader")
	reqChat.Header.Set("X-Magpie-Session", "sess-test-1")

	respChat, err := client.Do(reqChat)
	if err != nil {
		t.Fatalf("POST /v1/chat/completions failed: %v", err)
	}
	defer respChat.Body.Close()
	if respChat.Header.Get("X-Magpie-Selected-Pool") != "pool-free-codebuddy" {
		t.Fatalf("expected X-Magpie-Selected-Pool=pool-free-codebuddy, got %s", respChat.Header.Get("X-Magpie-Selected-Pool"))
	}

	// 4. POST /v1/chat/completions (SSE streaming with tools)
	streamBody := `{
		"model": "fast",
		"stream": true,
		"messages": [{"role": "user", "content": "实现采供接口"}],
		"tools": [{"type": "function", "function": {"name": "write_file"}}]
	}`
	reqStream, _ := http.NewRequest(http.MethodPost, ts.URL+"/v1/chat/completions", strings.NewReader(streamBody))
	reqStream.Header.Set("Content-Type", "application/json")
	reqStream.Header.Set("Authorization", "Bearer magpie-emp-backend")
	respStream, err := client.Do(reqStream)
	if err != nil {
		t.Fatalf("SSE chat completions failed: %v", err)
	}
	defer respStream.Body.Close()
	sseBytes, _ := io.ReadAll(respStream.Body)
	sseStr := string(sseBytes)
	if !strings.Contains(sseStr, "chat.completion.chunk") || !strings.Contains(sseStr, "write_file") || !strings.Contains(sseStr, "data: [DONE]") {
		t.Fatalf("unexpected SSE stream output: %s", sseStr)
	}

	// 5. POST /v1/embeddings (384-dim check)
	embBody := `{"model": "text-embedding-3-small", "input": ["采供鉴权接口", "Token REST API"]}`
	respEmb, err := client.Post(ts.URL+"/v1/embeddings", "application/json", strings.NewReader(embBody))
	if err != nil {
		t.Fatalf("POST /v1/embeddings failed: %v", err)
	}
	defer respEmb.Body.Close()
	if respEmb.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 OK on embeddings, got %d", respEmb.StatusCode)
	}
	var embPayload struct {
		Data []struct {
			Embedding []float32 `json:"embedding"`
		} `json:"data"`
	}
	_ = json.NewDecoder(respEmb.Body).Decode(&embPayload)
	if len(embPayload.Data) != 2 || len(embPayload.Data[0].Embedding) != 384 {
		t.Fatalf("expected 2 embeddings of 384 dims, got %d", len(embPayload.Data))
	}

	// 6. POST /v1/magpie/quotas/simulate (exhaust free pool + enable forceOfflineEmbeddings)
	simBody := `{"poolId": "pool-free-codebuddy", "remainingPercent": 0, "forceRateLimit": true, "forceOfflineEmbeddings": true}`
	respSim, err := client.Post(ts.URL+"/v1/magpie/quotas/simulate", "application/json", bytes.NewBufferString(simBody))
	if err != nil {
		t.Fatalf("POST /v1/magpie/quotas/simulate failed: %v", err)
	}
	defer respSim.Body.Close()

	// Verify /v1/embeddings now returns 503 Service Unavailable
	respEmb503, err := client.Post(ts.URL+"/v1/embeddings", "application/json", strings.NewReader(embBody))
	if err != nil {
		t.Fatalf("POST /v1/embeddings (503 test) failed: %v", err)
	}
	defer respEmb503.Body.Close()
	if respEmb503.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when forceOfflineEmbeddings=true, got %d", respEmb503.StatusCode)
	}

	// Verify chat completion now fails over to pool-main-deepseek
	reqFailover, _ := http.NewRequest(http.MethodPost, ts.URL+"/v1/chat/completions", strings.NewReader(chatBody))
	reqFailover.Header.Set("Content-Type", "application/json")
	reqFailover.Header.Set("X-Magpie-Session", "sess-failover")
	respFailover, err := client.Do(reqFailover)
	if err != nil {
		t.Fatalf("failover chat completion failed: %v", err)
	}
	defer respFailover.Body.Close()
	if respFailover.Header.Get("X-Magpie-Selected-Pool") != "pool-main-deepseek" {
		t.Fatalf("expected failover to pool-main-deepseek, got %s", respFailover.Header.Get("X-Magpie-Selected-Pool"))
	}
	if respFailover.Header.Get("X-Magpie-Selected-Model") != "deepseek-reasoner" {
		t.Fatalf("expected failover model deepseek-reasoner, got %s", respFailover.Header.Get("X-Magpie-Selected-Model"))
	}

	// 7. GET /v1/magpie/route?session=sess-failover
	respRoute, err := client.Get(ts.URL + "/v1/magpie/route?session=sess-failover")
	if err != nil {
		t.Fatalf("GET /v1/magpie/route failed: %v", err)
	}
	defer respRoute.Body.Close()
	var routePayload map[string]any
	_ = json.NewDecoder(respRoute.Body).Decode(&routePayload)
	if routePayload["selectedPool"] != "pool-main-deepseek" {
		t.Fatalf("unexpected route payload: %+v", routePayload)
	}

	// 8. GET /v1/magpie/usage & /v1/magpie/limit
	respUsage, err := client.Get(ts.URL + "/v1/magpie/usage")
	if err != nil {
		t.Fatalf("GET /v1/magpie/usage failed: %v", err)
	}
	defer respUsage.Body.Close()
	var usagePayload map[string]any
	_ = json.NewDecoder(respUsage.Body).Decode(&usagePayload)
	if int(usagePayload["totalCalls"].(float64)) < 3 {
		t.Fatalf("expected totalCalls >= 3, got %v", usagePayload["totalCalls"])
	}
}
