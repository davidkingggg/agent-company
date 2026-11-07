package embedding

import (
	"crypto/sha256"
	"encoding/binary"
	"math"
	"strings"
	"unicode"
)

const Dimensions = 384

type domainCluster struct {
	dims     [4]int
	keywords []string
}

var clusters = []domainCluster{
	{
		dims: [4]int{0, 1, 2, 3},
		keywords: []string{
			"鉴权", "认证", "权限", "授权", "登录", "安全", "密码", "密钥", "令牌",
			"token", "auth", "authentication", "authorization", "jwt", "login", "security", "oauth", "bearer",
		},
	},
	{
		dims: [4]int{4, 5, 6, 7},
		keywords: []string{
			"接口", "契约", "协议", "字段", "参数", "响应", "状态码", "请求", "路由", "端点", "规范",
			"api", "rest", "restful", "json", "http", "endpoint", "schema", "contract", "payload", "header",
		},
	},
	{
		dims: [4]int{8, 9, 10, 11},
		keywords: []string{
			"采供", "采购", "供应商", "订单", "重构", "结算", "库存", "合同", "履约", "供应链",
			"procurement", "order", "supplier", "supply", "refactor", "purchase",
		},
	},
	{
		dims: [4]int{12, 13, 14, 15},
		keywords: []string{
			"记忆", "知识库", "双链", "笔记", "文档", "向量", "检索", "嵌入", "索引", "同步",
			"obsidian", "vault", "memory", "markdown", "frontmatter", "embedding", "onnx", "sqlite-vec", "vector", "watcher", "bge",
		},
	},
	{
		dims: [4]int{16, 17, 18, 19},
		keywords: []string{
			"分支", "合并", "隔离", "工作区", "代码", "提交", "工单", "看板", "审查", "验收",
			"worktree", "git", "merge", "squash", "branch", "commit", "ticket", "kanban", "pr",
		},
	},
	{
		dims: [4]int{20, 21, 22, 23},
		keywords: []string{
			"前端", "界面", "组件", "抽屉", "弹窗", "样式", "交互", "页面", "视图", "王ui",
			"ui", "frontend", "react", "tailwind", "drawer", "modal", "card", "component",
		},
	},
	{
		dims: [4]int{24, 25, 26, 27},
		keywords: []string{
			"后端", "数据库", "存储", "事务", "断电", "崩溃", "恢复", "续跑", "队列", "服务", "李后端",
			"backend", "sqlite", "wal", "database", "crash", "recovery", "resume", "persistence",
		},
	},
	{
		dims: [4]int{28, 29, 30, 31},
		keywords: []string{
			"审批", "拦截", "高危", "红灯", "绿灯", "沙箱", "董事长", "白名单", "超时", "熔断", "路径", "越权",
			"guard", "sandbox", "attention", "approval", "whitelist", "timeout",
		},
	},
	{
		dims: [4]int{32, 33, 34, 35},
		keywords: []string{
			"额度", "网关", "模型", "切流", "降级", "备用", "推理", "预算", "免费",
			"magpie", "quota", "pool", "failover", "fallback", "codebuddy", "deepseek", "claude", "kimi",
		},
	},
	{
		dims: [4]int{36, 37, 38, 39},
		keywords: []string{
			"测试", "单测", "断言", "校验", "覆盖率", "通过", "质检", "赵qa",
			"test", "qa", "unit", "vitest", "playwright", "verify", "spec",
		},
	},
	{
		dims: [4]int{40, 41, 42, 43},
		keywords: []string{
			"私聊", "协同", "对齐", "咨询", "主管", "派发", "拆解", "拆单", "汇聚", "批次", "张主管",
			"ask_colleague", "dm", "capsule", "leader", "supervisor", "router", "fan_out",
		},
	},
}

// Engine computes deterministic 384-dimensional L2-normalized semantic embeddings.
type Engine struct{}

// NewEngine returns a new 384-dimensional semantic embedding Engine.
func NewEngine() *Engine {
	return &Engine{}
}

// Embed computes a 384-dimensional L2-normalized float32 vector for a single text string.
func (e *Engine) Embed(text string) []float32 {
	vec := make([]float64, Dimensions)
	cleaned := strings.ToLower(strings.TrimSpace(text))
	if cleaned == "" {
		out := make([]float32, Dimensions)
		out[0] = 1.0
		return out
	}

	// 1. Project domain semantic clusters onto dedicated anchor dimensions (0..43)
	for _, c := range clusters {
		matches := 0
		for _, kw := range c.keywords {
			if strings.Contains(cleaned, kw) {
				matches++
			}
		}
		if matches > 0 {
			// Smooth saturating boost so shared domain concepts strongly align
			boost := 4.5 * (1.0 + 0.35*math.Min(float64(matches-1), 4.0))
			vec[c.dims[0]] += boost
			vec[c.dims[1]] += boost * 0.9
			vec[c.dims[2]] -= boost * 0.8
			vec[c.dims[3]] += boost * 0.7
		}
	}

	// 2. Extract CJK unigrams, CJK bigrams, and ASCII word/prefix tokens
	var hanzi []rune
	var wordBuf strings.Builder

	flushWord := func() {
		if wordBuf.Len() == 0 {
			return
		}
		w := wordBuf.String()
		wordBuf.Reset()
		projectFeature(vec, "w:"+w, 2.0)
		if len(w) >= 4 {
			projectFeature(vec, "p:"+w[:4], 1.2)
		}
	}

	for _, r := range cleaned {
		if isCJK(r) {
			flushWord()
			hanzi = append(hanzi, r)
			projectFeature(vec, "c1:"+string(r), 1.0)
		} else if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' {
			wordBuf.WriteRune(r)
		} else {
			flushWord()
		}
	}
	flushWord()

	for i := 0; i+1 < len(hanzi); i++ {
		bigram := string([]rune{hanzi[i], hanzi[i+1]})
		projectFeature(vec, "c2:"+bigram, 1.8)
	}

	// 3. L2 normalize to unit length
	var sumSq float64
	for _, v := range vec {
		sumSq += v * v
	}

	out := make([]float32, Dimensions)
	if sumSq < 1e-12 {
		out[0] = 1.0
		return out
	}
	norm := math.Sqrt(sumSq)
	for i, v := range vec {
		out[i] = float32(v / norm)
	}
	return out
}

// EmbedBatch computes 384-dimensional embeddings for a slice of strings.
func (e *Engine) EmbedBatch(texts []string) [][]float32 {
	res := make([][]float32, len(texts))
	for i, t := range texts {
		res[i] = e.Embed(t)
	}
	return res
}

func isCJK(r rune) bool {
	return (r >= 0x4E00 && r <= 0x9FFF) || (r >= 0x3400 && r <= 0x4DBF)
}

func projectFeature(vec []float64, feature string, weight float64) {
	sum := sha256.Sum256([]byte(feature))
	// Project into dimensions 48..383 so hash features don't collide with cluster anchors 0..47
	span := uint32(Dimensions - 48)
	for i := 0; i < 3; i++ {
		offset := i * 8
		h := binary.LittleEndian.Uint32(sum[offset : offset+4])
		signBit := sum[offset+4] & 1
		idx := 48 + int(h%span)
		if signBit == 0 {
			vec[idx] += weight
		} else {
			vec[idx] -= weight
		}
	}
}

// CosineSimilarity computes the cosine similarity between two float32 vectors.
func CosineSimilarity(a, b []float32) float64 {
	if len(a) != len(b) || len(a) == 0 {
		return 0
	}
	var dot, normA, normB float64
	for i := range a {
		va := float64(a[i])
		vb := float64(b[i])
		dot += va * vb
		normA += va * va
		normB += vb * vb
	}
	if normA < 1e-12 || normB < 1e-12 {
		return 0
	}
	return dot / (math.Sqrt(normA) * math.Sqrt(normB))
}
