package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"agent-company/magpie/internal/agent"
	"agent-company/magpie/internal/config"
	"agent-company/magpie/internal/embedding"
	"agent-company/magpie/internal/pools"
)

// ModelInfo describes a model or role-tier routing group exposed by GET /v1/models.
type ModelInfo struct {
	ID                       string   `json:"id"`
	Object                   string   `json:"object"`
	Created                  int64    `json:"created"`
	OwnedBy                  string   `json:"owned_by"`
	DisplayName              string   `json:"display_name"`
	Kind                     string   `json:"kind"`
	Tier                     string   `json:"tier,omitempty"`
	Reasoning                bool     `json:"reasoning"`
	SupportedReasoningLevels []string `json:"supported_reasoning_levels,omitempty"`
	Dimensions               int      `json:"dimensions,omitempty"`
	ContextWindow            int      `json:"context_window"`
	MaxOutputTokens          int      `json:"max_output_tokens"`
}

// Server encapsulates the Magpie HTTP/SSE Gateway handlers and state managers.
type Server struct {
	cfg       *config.Config
	pools     *pools.Manager
	embedder  *embedding.Engine
	responder *agent.Responder
	mux       *http.ServeMux
}

// NewServer creates and wires a new Magpie HTTP Server.
func NewServer(cfg *config.Config) *Server {
	if cfg == nil {
		cfg = config.DefaultConfig()
	}
	s := &Server{
		cfg:       cfg,
		pools:     pools.NewManager(),
		embedder:  embedding.NewEngine(),
		responder: agent.NewResponder(cfg.UpstreamURL, cfg.UpstreamAPIKey),
		mux:       http.NewServeMux(),
	}
	s.registerRoutes()
	return s
}

// Handler returns the root http.Handler wrapped with CORS middleware.
func (s *Server) Handler() http.Handler {
	return s.corsMiddleware(s.mux)
}

func (s *Server) registerRoutes() {
	s.mux.HandleFunc("/api/hello", s.handleHello)
	s.mux.HandleFunc("/health", s.handleHello)
	s.mux.HandleFunc("/v1/models", s.handleModels)
	s.mux.HandleFunc("/v1/chat/completions", s.handleChatCompletions)
	s.mux.HandleFunc("/v1/responses", s.handleChatCompletions)
	s.mux.HandleFunc("/v1/messages", s.handleChatCompletions)
	s.mux.HandleFunc("/v1/embeddings", s.handleEmbeddings)
	s.mux.HandleFunc("/v1/magpie/quotas", s.handleQuotas)
	s.mux.HandleFunc("/v1/magpie/quotas/simulate", s.handleQuotasSimulate)
	s.mux.HandleFunc("/v1/magpie/route", s.handleRoute)
	s.mux.HandleFunc("/v1/magpie/usage", s.handleUsage)
	s.mux.HandleFunc("/v1/magpie/usage/requests", s.handleUsageRequests)
	s.mux.HandleFunc("/v1/magpie/limit", s.handleLimit)
}

func (s *Server) corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		reqHeaders := r.Header.Get("Access-Control-Request-Headers")
		if reqHeaders != "" {
			w.Header().Set("Access-Control-Allow-Headers", reqHeaders)
		} else {
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Magpie-Session, X-Magpie-Employee, Accept")
		}
		w.Header().Set("Access-Control-Expose-Headers", "X-Magpie-Selected-Pool, X-Magpie-Selected-Model, X-Magpie-Session")

		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleHello(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed", "invalid_request_error")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"name":    "magpie",
		"version": s.cfg.Version,
		"status":  "ok",
		"port":    s.cfg.Port,
	})
}

func (s *Server) handleModels(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed", "invalid_request_error")
		return
	}

	const createdTs int64 = 1762530000
	allModels := []ModelInfo{
		{
			ID:                       "reasoning",
			Object:                   "model",
			Created:                  createdTs,
			OwnedBy:                  "magpie-group",
			DisplayName:              "Reasoning Tier (DeepSeek R1 / Claude)",
			Kind:                     "chat",
			Tier:                     "reasoning",
			Reasoning:                true,
			SupportedReasoningLevels: []string{"low", "medium", "high"},
			ContextWindow:            128000,
			MaxOutputTokens:          16384,
		},
		{
			ID:                       "fast",
			Object:                   "model",
			Created:                  createdTs,
			OwnedBy:                  "magpie-group",
			DisplayName:              "Fast Tier (CodeBuddy / DeepSeek V3)",
			Kind:                     "chat",
			Tier:                     "fast",
			Reasoning:                false,
			SupportedReasoningLevels: []string{},
			ContextWindow:            128000,
			MaxOutputTokens:          8192,
		},
		{
			ID:                       "creative",
			Object:                   "model",
			Created:                  createdTs,
			OwnedBy:                  "magpie-group",
			DisplayName:              "Creative Tier (Claude 3.7 Sonnet / Kimi K2)",
			Kind:                     "chat",
			Tier:                     "creative",
			Reasoning:                true,
			SupportedReasoningLevels: []string{"low", "medium", "high"},
			ContextWindow:            200000,
			MaxOutputTokens:          16384,
		},
		{
			ID:              "codebuddy-deepseek-v3",
			Object:          "model",
			Created:         createdTs,
			OwnedBy:         "pool-free-codebuddy",
			DisplayName:     "CodeBuddy DeepSeek V3 (Free Pool)",
			Kind:            "chat",
			Reasoning:       false,
			ContextWindow:   128000,
			MaxOutputTokens: 8192,
		},
		{
			ID:                       "codebuddy-claude",
			Object:                   "model",
			Created:                  createdTs,
			OwnedBy:                  "pool-free-codebuddy",
			DisplayName:              "CodeBuddy Claude (Free Pool)",
			Kind:                     "chat",
			Reasoning:                true,
			SupportedReasoningLevels: []string{"low", "medium", "high"},
			ContextWindow:            200000,
			MaxOutputTokens:          8192,
		},
		{
			ID:                       "deepseek-reasoner",
			Object:                   "model",
			Created:                  createdTs,
			OwnedBy:                  "pool-main-deepseek",
			DisplayName:              "DeepSeek R1 Reasoner",
			Kind:                     "chat",
			Reasoning:                true,
			SupportedReasoningLevels: []string{"low", "medium", "high"},
			ContextWindow:            128000,
			MaxOutputTokens:          16384,
		},
		{
			ID:              "deepseek-chat",
			Object:          "model",
			Created:         createdTs,
			OwnedBy:         "pool-main-deepseek",
			DisplayName:     "DeepSeek V3 Chat",
			Kind:            "chat",
			Reasoning:       false,
			ContextWindow:   128000,
			MaxOutputTokens: 8192,
		},
		{
			ID:                       "claude-3-7-sonnet",
			Object:                   "model",
			Created:                  createdTs,
			OwnedBy:                  "pool-main-claude",
			DisplayName:              "Claude 3.7 Sonnet",
			Kind:                     "chat",
			Reasoning:                true,
			SupportedReasoningLevels: []string{"low", "medium", "high"},
			ContextWindow:            200000,
			MaxOutputTokens:          16384,
		},
		{
			ID:              "kimi-k2",
			Object:          "model",
			Created:         createdTs,
			OwnedBy:         "pool-main-claude",
			DisplayName:     "Kimi K2",
			Kind:            "chat",
			Reasoning:       false,
			ContextWindow:   200000,
			MaxOutputTokens: 8192,
		},
		{
			ID:              "text-embedding-3-small",
			Object:          "model",
			Created:         createdTs,
			OwnedBy:         "magpie-embedding",
			DisplayName:     "OpenAI Text Embedding 3 Small (384d)",
			Kind:            "embedding",
			Dimensions:      384,
			ContextWindow:   8192,
			MaxOutputTokens: 0,
		},
		{
			ID:              "bge-small-zh-v1.5",
			Object:          "model",
			Created:         createdTs,
			OwnedBy:         "magpie-embedding",
			DisplayName:     "BGE Small ZH v1.5 (384d)",
			Kind:            "embedding",
			Dimensions:      384,
			ContextWindow:   512,
			MaxOutputTokens: 0,
		},
	}

	kindFilter := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("kind")))
	tierFilter := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("tier")))

	filtered := make([]ModelInfo, 0, len(allModels))
	for _, m := range allModels {
		if kindFilter != "" && kindFilter != "all" && m.Kind != kindFilter {
			continue
		}
		if tierFilter != "" && m.Tier != tierFilter && m.ID != tierFilter {
			continue
		}
		filtered = append(filtered, m)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"object": "list",
		"data":   filtered,
	})
}

func (s *Server) handleChatCompletions(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed", "invalid_request_error")
		return
	}

	start := time.Now()
	var req agent.ChatCompletionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error(), "invalid_request_error")
		return
	}

	if len(req.Messages) == 0 {
		writeJSONError(w, http.StatusBadRequest, "messages is required and must be non-empty", "invalid_request_error")
		return
	}

	if strings.TrimSpace(req.Model) == "" {
		req.Model = "fast"
	}

	sessionID := strings.TrimSpace(r.Header.Get("X-Magpie-Session"))
	if sessionID == "" {
		sessionID = "default"
	}
	employeeID := pools.ParseEmployeeID(r.Header.Get("Authorization"), r.Header.Get("X-Magpie-Employee"))

	route := s.pools.Route(req.Model, sessionID)

	w.Header().Set("X-Magpie-Selected-Pool", route.SelectedPool)
	w.Header().Set("X-Magpie-Selected-Model", route.SelectedModel)
	w.Header().Set("X-Magpie-Session", route.Session)

	resp := s.responder.Respond(req, route.SelectedModel, employeeID)
	latencyMs := time.Since(start).Milliseconds()

	s.pools.RecordUsage(
		employeeID,
		sessionID,
		req.Model,
		route.SelectedPool,
		route.SelectedModel,
		resp.Usage.PromptTokens,
		resp.Usage.CompletionTokens,
		latencyMs,
	)

	if req.Stream {
		s.streamChatCompletion(w, resp)
		return
	}

	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) streamChatCompletion(w http.ResponseWriter, resp agent.ChatCompletionResponse) {
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.WriteHeader(http.StatusOK)

	flusher, _ := w.(http.Flusher)
	sendSSE := func(payload any) {
		b, _ := json.Marshal(payload)
		_, _ = fmt.Fprintf(w, "data: %s\n\n", string(b))
		if flusher != nil {
			flusher.Flush()
		}
	}

	if len(resp.Choices) == 0 {
		_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
		if flusher != nil {
			flusher.Flush()
		}
		return
	}

	choice := resp.Choices[0]

	// 1. Role announcement chunk
	sendSSE(map[string]any{
		"id":      resp.ID,
		"object":  "chat.completion.chunk",
		"created": resp.Created,
		"model":   resp.Model,
		"choices": []map[string]any{
			{
				"index": 0,
				"delta": map[string]any{
					"role": "assistant",
				},
				"finish_reason": nil,
			},
		},
	})

	// 2. Optional reasoning_content chunk
	if choice.Message.ReasoningContent != "" {
		sendSSE(map[string]any{
			"id":      resp.ID,
			"object":  "chat.completion.chunk",
			"created": resp.Created,
			"model":   resp.Model,
			"choices": []map[string]any{
				{
					"index": 0,
					"delta": map[string]any{
						"reasoning_content": choice.Message.ReasoningContent,
					},
					"finish_reason": nil,
				},
			},
		})
	}

	// 3. Tool calls or content chunks
	if len(choice.Message.ToolCalls) > 0 {
		streamCalls := make([]map[string]any, len(choice.Message.ToolCalls))
		for i, tc := range choice.Message.ToolCalls {
			streamCalls[i] = map[string]any{
				"index": i,
				"id":    tc.ID,
				"type":  tc.Type,
				"function": map[string]any{
					"name":      tc.Function.Name,
					"arguments": tc.Function.Arguments,
				},
			}
		}
		sendSSE(map[string]any{
			"id":      resp.ID,
			"object":  "chat.completion.chunk",
			"created": resp.Created,
			"model":   resp.Model,
			"choices": []map[string]any{
				{
					"index": 0,
					"delta": map[string]any{
						"tool_calls": streamCalls,
					},
					"finish_reason": nil,
				},
			},
		})
	} else {
		text := choice.Message.ContentString()
		chunks := splitIntoChunks(text, 2)
		for _, part := range chunks {
			sendSSE(map[string]any{
				"id":      resp.ID,
				"object":  "chat.completion.chunk",
				"created": resp.Created,
				"model":   resp.Model,
				"choices": []map[string]any{
					{
						"index": 0,
						"delta": map[string]any{
							"content": part,
						},
						"finish_reason": nil,
					},
				},
			})
		}
	}

	// 4. Final finish_reason + usage chunk
	sendSSE(map[string]any{
		"id":      resp.ID,
		"object":  "chat.completion.chunk",
		"created": resp.Created,
		"model":   resp.Model,
		"choices": []map[string]any{
			{
				"index":         0,
				"delta":         map[string]any{},
				"finish_reason": choice.FinishReason,
			},
		},
		"usage": resp.Usage,
	})

	_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
	if flusher != nil {
		flusher.Flush()
	}
}

func splitIntoChunks(s string, count int) []string {
	if s == "" || count <= 1 {
		return []string{s}
	}
	runes := []rune(s)
	if len(runes) < 8 {
		return []string{s}
	}
	mid := len(runes) / 2
	return []string{string(runes[:mid]), string(runes[mid:])}
}

type embeddingRequest struct {
	Model string `json:"model"`
	Input any    `json:"input"`
}

func (s *Server) handleEmbeddings(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed", "invalid_request_error")
		return
	}

	if s.pools.IsOfflineEmbeddingsForced() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{
			"error": map[string]any{
				"message": "Cloud embedding service is offline (simulated); fallback to local ONNX bge-small-zh-v1.5",
				"type":    "service_unavailable",
				"code":    "embedding_offline",
			},
		})
		return
	}

	start := time.Now()
	var req embeddingRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload: "+err.Error(), "invalid_request_error")
		return
	}

	inputs := parseEmbeddingInputs(req.Input)
	if len(inputs) == 0 {
		writeJSONError(w, http.StatusBadRequest, "input is required", "invalid_request_error")
		return
	}

	model := strings.TrimSpace(req.Model)
	if model == "" {
		model = "text-embedding-3-small"
	}

	vectors := s.embedder.EmbedBatch(inputs)
	data := make([]map[string]any, len(vectors))
	promptTokens := 0
	for i, vec := range vectors {
		data[i] = map[string]any{
			"object":    "embedding",
			"index":     i,
			"embedding": vec,
		}
		promptTokens += len([]rune(inputs[i]))/2 + 4
	}

	employeeID := pools.ParseEmployeeID(r.Header.Get("Authorization"), r.Header.Get("X-Magpie-Employee"))
	sessionID := strings.TrimSpace(r.Header.Get("X-Magpie-Session"))
	s.pools.RecordUsage(employeeID, sessionID, model, "pool-free-codebuddy", model, promptTokens, 0, time.Since(start).Milliseconds())

	writeJSON(w, http.StatusOK, map[string]any{
		"object": "list",
		"data":   data,
		"model":  model,
		"usage": map[string]any{
			"prompt_tokens": promptTokens,
			"total_tokens":  promptTokens,
		},
	})
}

func parseEmbeddingInputs(raw any) []string {
	if raw == nil {
		return nil
	}
	switch v := raw.(type) {
	case string:
		return []string{v}
	case []any:
		out := make([]string, 0, len(v))
		for _, item := range v {
			if s, ok := item.(string); ok {
				out = append(out, s)
			} else {
				b, _ := json.Marshal(item)
				out = append(out, string(b))
			}
		}
		return out
	default:
		return nil
	}
}

func (s *Server) handleQuotas(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed", "invalid_request_error")
		return
	}
	writeJSON(w, http.StatusOK, s.pools.GetQuotas())
}

func (s *Server) handleQuotasSimulate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed", "invalid_request_error")
		return
	}

	var req pools.SimulateRequest
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&req)
	}
	state := s.pools.Simulate(req)
	writeJSON(w, http.StatusOK, state)
}

func (s *Server) handleRoute(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed", "invalid_request_error")
		return
	}
	session := strings.TrimSpace(r.URL.Query().Get("session"))
	if session == "" {
		session = strings.TrimSpace(r.Header.Get("X-Magpie-Session"))
	}
	writeJSON(w, http.StatusOK, s.pools.GetSessionRoute(session))
}

func (s *Server) handleUsage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed", "invalid_request_error")
		return
	}
	writeJSON(w, http.StatusOK, s.pools.GetUsage())
}

func (s *Server) handleUsageRequests(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed", "invalid_request_error")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"requests": s.pools.GetRequestLogs(),
	})
}

func (s *Server) handleLimit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed", "invalid_request_error")
		return
	}
	writeJSON(w, http.StatusOK, s.pools.GetLimit())
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, message string, errType string) {
	writeJSON(w, status, map[string]any{
		"error": map[string]any{
			"message": message,
			"type":    errType,
		},
	})
}
