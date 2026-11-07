package embedding

import (
	"math"
	"testing"
)

func TestEmbedDimensionsAndNorm(t *testing.T) {
	eng := NewEngine()
	vec := eng.Embed("采供系统 Token 鉴权与 REST API 接口规范")

	if len(vec) != 384 {
		t.Fatalf("expected 384 dimensions, got %d", len(vec))
	}

	var sumSq float64
	for _, v := range vec {
		sumSq += float64(v) * float64(v)
	}
	norm := math.Sqrt(sumSq)
	if math.Abs(norm-1.0) > 1e-5 {
		t.Fatalf("expected L2 norm ~1.0, got %f", norm)
	}

	// Determinism check
	vec2 := eng.Embed("采供系统 Token 鉴权与 REST API 接口规范")
	for i := range vec {
		if vec[i] != vec2[i] {
			t.Fatalf("embedding not deterministic at index %d", i)
		}
	}
}

func TestSemanticSimilarity(t *testing.T) {
	eng := NewEngine()

	docAuth := eng.Embed("采供系统 Token 鉴权与 REST API 接口规范")
	queryAuth := eng.Embed("采供鉴权接口与登录权限契约")
	queryCrossLang := eng.Embed("procurement auth token rest api contract")
	unrelated := eng.Embed("今日食堂午餐菜单：红烧排骨、清炒时蔬与紫菜蛋花汤")

	simZH := CosineSimilarity(docAuth, queryAuth)
	if simZH <= 0.5 {
		t.Fatalf("expected related ZH similarity > 0.5, got %f", simZH)
	}

	simCross := CosineSimilarity(docAuth, queryCrossLang)
	if simCross <= 0.5 {
		t.Fatalf("expected cross-language ZH/EN similarity > 0.5, got %f", simCross)
	}

	simUnrelated := CosineSimilarity(docAuth, unrelated)
	if simUnrelated >= 0.2 {
		t.Fatalf("expected unrelated similarity < 0.2, got %f", simUnrelated)
	}
}
