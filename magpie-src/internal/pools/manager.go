package pools

import (
	"fmt"
	"strings"
	"sync"
	"time"
)

// QuotaPool represents a single model quota pool managed by Magpie.
type QuotaPool struct {
	ID               string   `json:"id"`
	Name             string   `json:"name"`
	Tier             string   `json:"tier"`
	RemainingPercent int      `json:"remainingPercent"`
	Status           string   `json:"status"` // "active" | "standby" | "exhausted" | "rate_limited"
	Models           []string `json:"models"`
	ForceRateLimit   bool     `json:"forceRateLimit,omitempty"`
}

// QuotasState is the response payload for GET /v1/magpie/quotas and POST /v1/magpie/quotas/simulate.
type QuotasState struct {
	Pools                  []QuotaPool `json:"pools"`
	ActivePool             string      `json:"activePool"`
	FallbackCount          int         `json:"fallbackCount"`
	TotalCalls             int         `json:"totalCalls"`
	ForceOfflineEmbeddings bool        `json:"forceOfflineEmbeddings"`
}

// SimulateRequest represents the JSON payload for POST /v1/magpie/quotas/simulate.
type SimulateRequest struct {
	PoolID                 *string `json:"poolId,omitempty"`
	RemainingPercent       *int    `json:"remainingPercent,omitempty"`
	ForceRateLimit         *bool   `json:"forceRateLimit,omitempty"`
	ForceOfflineEmbeddings *bool   `json:"forceOfflineEmbeddings,omitempty"`
	Reset                  *bool   `json:"reset,omitempty"`
}

// RouteResult captures the routing decision for a session/request.
type RouteResult struct {
	Session        string   `json:"session"`
	SelectedPool   string   `json:"selectedPool"`
	SelectedModel  string   `json:"selectedModel"`
	ResolvedTier   string   `json:"resolvedTier,omitempty"`
	FallbacksTried []string `json:"fallbacksTried"`
}

// UsageBucket holds call and token telemetry for an employee, pool, or tier.
type UsageBucket struct {
	Calls            int `json:"calls"`
	Tokens           int `json:"tokens"`
	PromptTokens     int `json:"promptTokens"`
	CompletionTokens int `json:"completionTokens"`
}

// UsageReport is returned by GET /v1/magpie/usage.
type UsageReport struct {
	TotalCalls       int                    `json:"totalCalls"`
	TotalTokens      int                    `json:"totalTokens"`
	PromptTokens     int                    `json:"promptTokens"`
	CompletionTokens int                    `json:"completionTokens"`
	ByEmployee       map[string]UsageBucket `json:"byEmployee"`
	ByPool           map[string]UsageBucket `json:"byPool"`
	ByTier           map[string]UsageBucket `json:"byTier"`
}

// RequestLogEntry represents a single tracked API request.
type RequestLogEntry struct {
	ID               string `json:"id"`
	Timestamp        int64  `json:"timestamp"`
	EmployeeID       string `json:"employeeId"`
	Session          string `json:"session"`
	RequestedModel   string `json:"requestedModel"`
	SelectedPool     string `json:"selectedPool"`
	SelectedModel    string `json:"selectedModel"`
	PromptTokens     int    `json:"promptTokens"`
	CompletionTokens int    `json:"completionTokens"`
	TotalTokens      int    `json:"totalTokens"`
	LatencyMs        int64  `json:"latencyMs"`
}

// LimitReport is returned by GET /v1/magpie/limit.
type LimitReport struct {
	MaxCalls        int    `json:"maxCalls"`
	CurrentCalls    int    `json:"currentCalls"`
	RemainingCalls  int    `json:"remainingCalls"`
	MaxHops         int    `json:"maxHops"`
	RateLimitStatus string `json:"rateLimitStatus"`
}

// Manager provides thread-safe management of quota pools, routing, simulation, and usage telemetry.
type Manager struct {
	mu                     sync.RWMutex
	pools                  []QuotaPool
	activePool             string
	fallbackCount          int
	totalCalls             int
	totalTokens            int
	promptTokens           int
	completionTokens       int
	forceOfflineEmbeddings bool
	sessionRoutes          map[string]RouteResult
	byEmployee             map[string]UsageBucket
	byPool                 map[string]UsageBucket
	byTier                 map[string]UsageBucket
	requestLog             []RequestLogEntry
	maxCalls               int
	maxHops                int
}

// NewManager creates and initializes a Manager with default quota pools.
func NewManager() *Manager {
	m := &Manager{
		maxCalls: 400,
		maxHops:  108,
	}
	m.resetLocked()
	return m
}

func (m *Manager) resetLocked() {
	m.pools = []QuotaPool{
		{
			ID:               "pool-free-codebuddy",
			Name:             "CodeBuddy",
			Tier:             "free",
			RemainingPercent: 82,
			Status:           "active",
			Models:           []string{"codebuddy-deepseek-v3", "codebuddy-claude"},
			ForceRateLimit:   false,
		},
		{
			ID:               "pool-main-deepseek",
			Name:             "DeepSeek V3 / R1",
			Tier:             "main",
			RemainingPercent: 100,
			Status:           "standby",
			Models:           []string{"deepseek-reasoner", "deepseek-chat"},
			ForceRateLimit:   false,
		},
		{
			ID:               "pool-main-claude",
			Name:             "Claude 3.7 / Kimi",
			Tier:             "main",
			RemainingPercent: 96,
			Status:           "standby",
			Models:           []string{"claude-3-7-sonnet", "kimi-k2"},
			ForceRateLimit:   false,
		},
	}
	m.activePool = "pool-free-codebuddy"
	m.fallbackCount = 0
	m.forceOfflineEmbeddings = false
	m.sessionRoutes = make(map[string]RouteResult)
	if m.byEmployee == nil {
		m.byEmployee = make(map[string]UsageBucket)
	}
	if m.byPool == nil {
		m.byPool = make(map[string]UsageBucket)
	}
	if m.byTier == nil {
		m.byTier = make(map[string]UsageBucket)
	}
	if m.requestLog == nil {
		m.requestLog = make([]RequestLogEntry, 0, 64)
	}
}

func isPoolHealthy(p *QuotaPool) bool {
	return p.RemainingPercent > 0 && !p.ForceRateLimit
}

// ResolveTier normalizes a requested model or tier name into one of: "reasoning", "creative", "fast".
func ResolveTier(requestedModel string) string {
	norm := strings.ToLower(strings.TrimSpace(requestedModel))
	switch norm {
	case "reasoning", "deepseek-reasoner", "codebuddy-claude", "r1", "o1", "o3":
		return "reasoning"
	case "creative", "claude-3-7-sonnet", "claude-3-5-sonnet", "kimi-k2", "claude":
		return "creative"
	default:
		return "fast"
	}
}

// GetQuotas returns a snapshot of the current quota pool state.
func (m *Manager) GetQuotas() QuotasState {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.snapshotLocked()
}

func (m *Manager) snapshotLocked() QuotasState {
	poolsCopy := make([]QuotaPool, len(m.pools))
	for i, p := range m.pools {
		modelsCopy := make([]string, len(p.Models))
		copy(modelsCopy, p.Models)
		poolsCopy[i] = QuotaPool{
			ID:               p.ID,
			Name:             p.Name,
			Tier:             p.Tier,
			RemainingPercent: p.RemainingPercent,
			Status:           p.Status,
			Models:           modelsCopy,
			ForceRateLimit:   p.ForceRateLimit,
		}
	}
	return QuotasState{
		Pools:                  poolsCopy,
		ActivePool:             m.activePool,
		FallbackCount:          m.fallbackCount,
		TotalCalls:             m.totalCalls,
		ForceOfflineEmbeddings: m.forceOfflineEmbeddings,
	}
}

// IsOfflineEmbeddingsForced returns true if cloud embeddings are simulated offline.
func (m *Manager) IsOfflineEmbeddingsForced() bool {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.forceOfflineEmbeddings
}

// Simulate updates pool quotas or simulation flags and returns the updated state.
func (m *Manager) Simulate(req SimulateRequest) QuotasState {
	m.mu.Lock()
	defer m.mu.Unlock()

	if req.Reset != nil && *req.Reset {
		m.resetLocked()
	}

	if req.ForceOfflineEmbeddings != nil {
		m.forceOfflineEmbeddings = *req.ForceOfflineEmbeddings
	}

	if req.RemainingPercent != nil || req.ForceRateLimit != nil || (req.PoolID != nil && *req.PoolID != "") {
		targetID := "pool-free-codebuddy"
		if req.PoolID != nil && strings.TrimSpace(*req.PoolID) != "" {
			targetID = strings.TrimSpace(*req.PoolID)
		}

		for i := range m.pools {
			if m.pools[i].ID == targetID {
				if req.RemainingPercent != nil {
					pct := *req.RemainingPercent
					if pct < 0 {
						pct = 0
					}
					if pct > 100 {
						pct = 100
					}
					m.pools[i].RemainingPercent = pct
				}
				if req.ForceRateLimit != nil {
					m.pools[i].ForceRateLimit = *req.ForceRateLimit
				}
				break
			}
		}

		m.reconcilePoolsLocked(true)
	}

	return m.snapshotLocked()
}

func (m *Manager) reconcilePoolsLocked(fromSimulation bool) {
	prevActive := m.activePool
	var firstHealthyID string

	for i := range m.pools {
		p := &m.pools[i]
		if p.RemainingPercent <= 0 {
			p.Status = "exhausted"
		} else if p.ForceRateLimit {
			p.Status = "rate_limited"
		} else {
			if firstHealthyID == "" {
				firstHealthyID = p.ID
				p.Status = "active"
			} else {
				p.Status = "standby"
			}
		}
	}

	if firstHealthyID == "" {
		// All pools exhausted/rate-limited; fallback to pool-main-deepseek as last resort
		firstHealthyID = "pool-main-deepseek"
	}

	m.activePool = firstHealthyID

	// If free pool became unhealthy, record fallback transition immediately so UI/API reflects it
	if len(m.pools) > 0 && !isPoolHealthy(&m.pools[0]) {
		if fromSimulation && (prevActive == "pool-free-codebuddy" || m.fallbackCount == 0) {
			m.fallbackCount++
		}
	}
}

// Route selects the appropriate pool and underlying model for the requested model/tier and session.
func (m *Manager) Route(requestedModel string, sessionID string) RouteResult {
	m.mu.Lock()
	defer m.mu.Unlock()

	if strings.TrimSpace(sessionID) == "" {
		sessionID = "default"
	}

	tier := ResolveTier(requestedModel)
	reqNorm := strings.ToLower(strings.TrimSpace(requestedModel))
	fallbacks := make([]string, 0)

	freePool := &m.pools[0]     // pool-free-codebuddy
	deepseekPool := &m.pools[1] // pool-main-deepseek
	claudePool := &m.pools[2]   // pool-main-claude

	var selectedPool string
	var selectedModel string

	if isPoolHealthy(freePool) {
		selectedPool = freePool.ID
		switch tier {
		case "reasoning", "creative":
			selectedModel = "codebuddy-claude"
		default:
			selectedModel = "codebuddy-deepseek-v3"
		}
	} else {
		// Free pool is exhausted or rate-limited -> failover!
		fallbacks = append(fallbacks, freePool.ID)
		m.fallbackCount++

		// Determine preferred main pool based on tier or explicit model
		preferClaude := tier == "creative" || reqNorm == "claude-3-7-sonnet" || reqNorm == "kimi-k2"

		if preferClaude {
			if isPoolHealthy(claudePool) {
				selectedPool = claudePool.ID
				if reqNorm == "kimi-k2" {
					selectedModel = "kimi-k2"
				} else {
					selectedModel = "claude-3-7-sonnet"
				}
			} else if isPoolHealthy(deepseekPool) {
				fallbacks = append(fallbacks, claudePool.ID)
				selectedPool = deepseekPool.ID
				selectedModel = "deepseek-chat"
			} else {
				selectedPool = claudePool.ID
				selectedModel = "claude-3-7-sonnet"
			}
		} else {
			if isPoolHealthy(deepseekPool) {
				selectedPool = deepseekPool.ID
				if tier == "reasoning" {
					selectedModel = "deepseek-reasoner"
				} else {
					selectedModel = "deepseek-chat"
				}
			} else if isPoolHealthy(claudePool) {
				fallbacks = append(fallbacks, deepseekPool.ID)
				selectedPool = claudePool.ID
				if tier == "reasoning" {
					selectedModel = "claude-3-7-sonnet"
				} else {
					selectedModel = "kimi-k2"
				}
			} else {
				selectedPool = deepseekPool.ID
				if tier == "reasoning" {
					selectedModel = "deepseek-reasoner"
				} else {
					selectedModel = "deepseek-chat"
				}
			}
		}

		// Update active pool & statuses
		m.activePool = selectedPool
		for i := range m.pools {
			if m.pools[i].ID == selectedPool && isPoolHealthy(&m.pools[i]) {
				m.pools[i].Status = "active"
			} else if isPoolHealthy(&m.pools[i]) {
				m.pools[i].Status = "standby"
			}
		}
	}

	res := RouteResult{
		Session:        sessionID,
		SelectedPool:   selectedPool,
		SelectedModel:  selectedModel,
		ResolvedTier:   tier,
		FallbacksTried: fallbacks,
	}
	m.sessionRoutes[sessionID] = res
	return res
}

// GetSessionRoute returns the last recorded RouteResult for a session, or computes the current route if not yet recorded.
func (m *Manager) GetSessionRoute(sessionID string) RouteResult {
	if strings.TrimSpace(sessionID) == "" {
		sessionID = "default"
	}

	m.mu.RLock()
	if existing, ok := m.sessionRoutes[sessionID]; ok {
		fallbacksCopy := make([]string, len(existing.FallbacksTried))
		copy(fallbacksCopy, existing.FallbacksTried)
		existing.FallbacksTried = fallbacksCopy
		m.mu.RUnlock()
		return existing
	}
	m.mu.RUnlock()

	// Compute current route snapshot without mutating fallbackCount
	m.mu.RLock()
	defer m.mu.RUnlock()
	freePool := &m.pools[0]
	deepseekPool := &m.pools[1]
	claudePool := &m.pools[2]

	if isPoolHealthy(freePool) {
		return RouteResult{
			Session:        sessionID,
			SelectedPool:   freePool.ID,
			SelectedModel:  "codebuddy-deepseek-v3",
			ResolvedTier:   "fast",
			FallbacksTried: []string{},
		}
	}
	if isPoolHealthy(deepseekPool) {
		return RouteResult{
			Session:        sessionID,
			SelectedPool:   deepseekPool.ID,
			SelectedModel:  "deepseek-chat",
			ResolvedTier:   "fast",
			FallbacksTried: []string{freePool.ID},
		}
	}
	return RouteResult{
		Session:        sessionID,
		SelectedPool:   claudePool.ID,
		SelectedModel:  "claude-3-7-sonnet",
		ResolvedTier:   "creative",
		FallbacksTried: []string{freePool.ID, deepseekPool.ID},
	}
}

// ParseEmployeeID extracts the employee ID from Authorization header (e.g., "Bearer magpie-emp-leader" -> "emp-leader").
func ParseEmployeeID(authHeader string, empHeader string) string {
	if strings.TrimSpace(empHeader) != "" {
		return strings.TrimSpace(empHeader)
	}
	raw := strings.TrimSpace(authHeader)
	if strings.HasPrefix(strings.ToLower(raw), "bearer ") {
		raw = strings.TrimSpace(raw[7:])
	}
	if raw == "" {
		return "anonymous"
	}
	if strings.HasPrefix(raw, "magpie-") {
		trimmed := strings.TrimPrefix(raw, "magpie-")
		if trimmed != "" {
			return trimmed
		}
	}
	return raw
}

// RecordUsage logs a completed request and updates per-employee, per-pool, and per-tier counters.
func (m *Manager) RecordUsage(employeeID, sessionID, requestedModel, selectedPool, selectedModel string, promptTokens, completionTokens int, latencyMs int64) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if employeeID == "" {
		employeeID = "anonymous"
	}
	if sessionID == "" {
		sessionID = "default"
	}
	totalTokens := promptTokens + completionTokens
	tier := ResolveTier(requestedModel)

	m.totalCalls++
	m.totalTokens += totalTokens
	m.promptTokens += promptTokens
	m.completionTokens += completionTokens

	empBucket := m.byEmployee[employeeID]
	empBucket.Calls++
	empBucket.Tokens += totalTokens
	empBucket.PromptTokens += promptTokens
	empBucket.CompletionTokens += completionTokens
	m.byEmployee[employeeID] = empBucket

	poolBucket := m.byPool[selectedPool]
	poolBucket.Calls++
	poolBucket.Tokens += totalTokens
	poolBucket.PromptTokens += promptTokens
	poolBucket.CompletionTokens += completionTokens
	m.byPool[selectedPool] = poolBucket

	tierBucket := m.byTier[tier]
	tierBucket.Calls++
	tierBucket.Tokens += totalTokens
	tierBucket.PromptTokens += promptTokens
	tierBucket.CompletionTokens += completionTokens
	m.byTier[tier] = tierBucket

	reqEntry := RequestLogEntry{
		ID:               fmt.Sprintf("req-%d", m.totalCalls),
		Timestamp:        time.Now().UnixMilli(),
		EmployeeID:       employeeID,
		Session:          sessionID,
		RequestedModel:   requestedModel,
		SelectedPool:     selectedPool,
		SelectedModel:    selectedModel,
		PromptTokens:     promptTokens,
		CompletionTokens: completionTokens,
		TotalTokens:      totalTokens,
		LatencyMs:        latencyMs,
	}
	m.requestLog = append(m.requestLog, reqEntry)
	if len(m.requestLog) > 200 {
		m.requestLog = m.requestLog[len(m.requestLog)-200:]
	}
}

// GetUsage returns the aggregated usage report.
func (m *Manager) GetUsage() UsageReport {
	m.mu.RLock()
	defer m.mu.RUnlock()

	byEmp := make(map[string]UsageBucket, len(m.byEmployee))
	for k, v := range m.byEmployee {
		byEmp[k] = v
	}
	byPool := make(map[string]UsageBucket, len(m.byPool))
	for k, v := range m.byPool {
		byPool[k] = v
	}
	byTier := make(map[string]UsageBucket, len(m.byTier))
	for k, v := range m.byTier {
		byTier[k] = v
	}

	return UsageReport{
		TotalCalls:       m.totalCalls,
		TotalTokens:      m.totalTokens,
		PromptTokens:     m.promptTokens,
		CompletionTokens: m.completionTokens,
		ByEmployee:       byEmp,
		ByPool:           byPool,
		ByTier:           byTier,
	}
}

// GetRequestLogs returns the recent request log entries.
func (m *Manager) GetRequestLogs() []RequestLogEntry {
	m.mu.RLock()
	defer m.mu.RUnlock()

	logs := make([]RequestLogEntry, len(m.requestLog))
	copy(logs, m.requestLog)
	return logs
}

// GetLimit returns the budget limit status.
func (m *Manager) GetLimit() LimitReport {
	m.mu.RLock()
	defer m.mu.RUnlock()

	rem := m.maxCalls - m.totalCalls
	if rem < 0 {
		rem = 0
	}
	status := "ok"
	if rem == 0 {
		status = "exhausted"
	} else if len(m.pools) > 0 && m.pools[0].ForceRateLimit {
		status = "failover_active"
	}
	return LimitReport{
		MaxCalls:        m.maxCalls,
		CurrentCalls:    m.totalCalls,
		RemainingCalls:  rem,
		MaxHops:         m.maxHops,
		RateLimitStatus: status,
	}
}
