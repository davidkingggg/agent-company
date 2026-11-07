package pools

import (
	"testing"
)

func TestManagerInitialStateAndRouting(t *testing.T) {
	m := NewManager()
	q := m.GetQuotas()

	if q.ActivePool != "pool-free-codebuddy" {
		t.Fatalf("expected activePool pool-free-codebuddy, got %s", q.ActivePool)
	}
	if len(q.Pools) != 3 {
		t.Fatalf("expected 3 pools, got %d", len(q.Pools))
	}
	if q.Pools[0].RemainingPercent != 82 || q.Pools[0].Status != "active" {
		t.Fatalf("unexpected free pool state: %+v", q.Pools[0])
	}

	// Route fast tier while free pool is healthy
	rFast := m.Route("fast", "sess-1")
	if rFast.SelectedPool != "pool-free-codebuddy" || rFast.SelectedModel != "codebuddy-deepseek-v3" {
		t.Fatalf("unexpected fast route: %+v", rFast)
	}
	if len(rFast.FallbacksTried) != 0 {
		t.Fatalf("expected 0 fallbacks, got %v", rFast.FallbacksTried)
	}

	// Route reasoning tier while free pool is healthy
	rReason := m.Route("reasoning", "sess-2")
	if rReason.SelectedPool != "pool-free-codebuddy" || rReason.SelectedModel != "codebuddy-claude" {
		t.Fatalf("unexpected reasoning route: %+v", rReason)
	}
}

func TestManagerFailoverAndReset(t *testing.T) {
	m := NewManager()

	zero := 0
	forceRL := true
	poolID := "pool-free-codebuddy"
	q := m.Simulate(SimulateRequest{
		PoolID:           &poolID,
		RemainingPercent: &zero,
		ForceRateLimit:   &forceRL,
	})

	if q.ActivePool != "pool-main-deepseek" {
		t.Fatalf("expected failover activePool pool-main-deepseek, got %s", q.ActivePool)
	}
	if q.FallbackCount < 1 {
		t.Fatalf("expected fallbackCount >= 1 after simulation, got %d", q.FallbackCount)
	}
	if q.Pools[0].Status != "exhausted" {
		t.Fatalf("expected pool-free-codebuddy status exhausted, got %s", q.Pools[0].Status)
	}

	// Route reasoning tier -> should hit pool-main-deepseek (deepseek-reasoner)
	rReason := m.Route("reasoning", "sess-failover-1")
	if rReason.SelectedPool != "pool-main-deepseek" || rReason.SelectedModel != "deepseek-reasoner" {
		t.Fatalf("expected pool-main-deepseek / deepseek-reasoner, got %+v", rReason)
	}
	if len(rReason.FallbacksTried) != 1 || rReason.FallbacksTried[0] != "pool-free-codebuddy" {
		t.Fatalf("expected fallbacksTried=[pool-free-codebuddy], got %v", rReason.FallbacksTried)
	}

	// Route creative tier -> should hit pool-main-claude (claude-3-7-sonnet)
	rCreative := m.Route("creative", "sess-failover-2")
	if rCreative.SelectedPool != "pool-main-claude" || rCreative.SelectedModel != "claude-3-7-sonnet" {
		t.Fatalf("expected pool-main-claude / claude-3-7-sonnet, got %+v", rCreative)
	}

	// Check session route lookup
	saved := m.GetSessionRoute("sess-failover-1")
	if saved.SelectedPool != "pool-main-deepseek" || saved.SelectedModel != "deepseek-reasoner" {
		t.Fatalf("unexpected saved session route: %+v", saved)
	}

	// Reset pools
	reset := true
	qReset := m.Simulate(SimulateRequest{Reset: &reset})
	if qReset.ActivePool != "pool-free-codebuddy" || qReset.Pools[0].RemainingPercent != 82 || qReset.FallbackCount != 0 {
		t.Fatalf("reset failed: %+v", qReset)
	}
}

func TestManagerUsageAndEmployeeParsing(t *testing.T) {
	m := NewManager()
	emp := ParseEmployeeID("Bearer magpie-emp-leader", "")
	if emp != "emp-leader" {
		t.Fatalf("expected emp-leader, got %s", emp)
	}

	m.RecordUsage(emp, "sess-u1", "reasoning", "pool-free-codebuddy", "codebuddy-claude", 100, 50, 12)
	usage := m.GetUsage()
	if usage.TotalCalls != 1 || usage.TotalTokens != 150 {
		t.Fatalf("unexpected usage totals: %+v", usage)
	}
	if usage.ByEmployee["emp-leader"].Calls != 1 || usage.ByEmployee["emp-leader"].Tokens != 150 {
		t.Fatalf("unexpected employee usage: %+v", usage.ByEmployee["emp-leader"])
	}
	if usage.ByTier["reasoning"].Calls != 1 {
		t.Fatalf("unexpected tier usage: %+v", usage.ByTier["reasoning"])
	}
}
