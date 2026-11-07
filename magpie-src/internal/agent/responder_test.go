package agent

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestSupervisorDecompositionAndReview(t *testing.T) {
	r := NewResponder("", "")

	// 1. Decomposition
	req := ChatCompletionRequest{
		Model: "reasoning",
		Messages: []ChatMessage{
			{Role: "system", Content: "你是张主管，负责拆解需求并派单。"},
			{Role: "user", Content: "请重构采供系统鉴权与订单接口"},
		},
	}
	resp := r.Respond(req, "deepseek-reasoner", "emp-leader")
	if len(resp.Choices) != 1 || resp.Choices[0].FinishReason != "stop" {
		t.Fatalf("unexpected supervisor choices: %+v", resp.Choices)
	}
	content := resp.Choices[0].Message.ContentString()
	if !strings.Contains(content, "@李后端") || !strings.Contains(content, "@王UI") {
		t.Fatalf("expected @李后端 and @王UI in decomposition, got: %s", content)
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(content), &parsed); err != nil {
		t.Fatalf("expected valid JSON decomposition, got error: %v", err)
	}

	// 2. Convergence Review
	reviewReq := ChatCompletionRequest{
		Model: "reasoning",
		Messages: []ChatMessage{
			{Role: "user", Content: "所有子工单已完成，请进行批次汇聚验收 (completed_results)"},
		},
	}
	reviewResp := r.Respond(reviewReq, "deepseek-reasoner", "emp-leader")
	if !strings.Contains(reviewResp.Choices[0].Message.ContentString(), "git merge --squash") {
		t.Fatalf("expected squash merge approval in review response")
	}
}

func TestWorkerMultiStepReActLoop(t *testing.T) {
	r := NewResponder("", "")
	tools := []ToolDefinition{
		{Type: "function", Function: ToolFunctionDef{Name: "ask_colleague"}},
		{Type: "function", Function: ToolFunctionDef{Name: "write_file"}},
		{Type: "function", Function: ToolFunctionDef{Name: "exec_cmd"}},
	}

	messages := []ChatMessage{
		{Role: "system", Content: "你是李后端，负责后端开发。"},
		{Role: "user", Content: "实现采供系统 Token 鉴权接口并与前端对齐"},
	}

	// Turn 1: should call ask_colleague
	resp1 := r.Respond(ChatCompletionRequest{Model: "reasoning", Messages: messages, Tools: tools}, "codebuddy-claude", "emp-backend")
	if resp1.Choices[0].FinishReason != "tool_calls" || len(resp1.Choices[0].Message.ToolCalls) != 1 {
		t.Fatalf("Turn 1 expected tool_calls, got %+v", resp1.Choices[0])
	}
	tc1 := resp1.Choices[0].Message.ToolCalls[0]
	if tc1.Function.Name != "ask_colleague" {
		t.Fatalf("Turn 1 expected ask_colleague, got %s", tc1.Function.Name)
	}

	// Append assistant + tool result for ask_colleague
	messages = append(messages, resp1.Choices[0].Message, ChatMessage{
		Role:       "tool",
		ToolCallID: tc1.ID,
		Name:       "ask_colleague",
		Content:    "已确认采用 REST JSON 契约 [[API规范v2]]",
	})

	// Turn 2: should call write_file
	resp2 := r.Respond(ChatCompletionRequest{Model: "reasoning", Messages: messages, Tools: tools}, "codebuddy-claude", "emp-backend")
	if resp2.Choices[0].FinishReason != "tool_calls" || resp2.Choices[0].Message.ToolCalls[0].Function.Name != "write_file" {
		t.Fatalf("Turn 2 expected write_file, got %+v", resp2.Choices[0])
	}
	tc2 := resp2.Choices[0].Message.ToolCalls[0]
	messages = append(messages, resp2.Choices[0].Message, ChatMessage{
		Role:       "tool",
		ToolCallID: tc2.ID,
		Name:       "write_file",
		Content:    `{"ok":true}`,
	})

	// Turn 3: should call exec_cmd
	resp3 := r.Respond(ChatCompletionRequest{Model: "reasoning", Messages: messages, Tools: tools}, "codebuddy-claude", "emp-backend")
	if resp3.Choices[0].FinishReason != "tool_calls" || resp3.Choices[0].Message.ToolCalls[0].Function.Name != "exec_cmd" {
		t.Fatalf("Turn 3 expected exec_cmd, got %+v", resp3.Choices[0])
	}
	tc3 := resp3.Choices[0].Message.ToolCalls[0]
	messages = append(messages, resp3.Choices[0].Message, ChatMessage{
		Role:       "tool",
		ToolCallID: tc3.ID,
		Name:       "exec_cmd",
		Content:    "On branch ticket-101\nnothing to commit, working tree clean",
	})

	// Turn 4: should terminate cleanly with finish_reason == "stop"
	resp4 := r.Respond(ChatCompletionRequest{Model: "reasoning", Messages: messages, Tools: tools}, "codebuddy-claude", "emp-backend")
	if resp4.Choices[0].FinishReason != "stop" {
		t.Fatalf("Turn 4 expected stop, got %s", resp4.Choices[0].FinishReason)
	}
	if !strings.Contains(resp4.Choices[0].Message.ContentString(), "[[API规范v2]]") {
		t.Fatalf("Turn 4 summary missing wiki-link reference: %s", resp4.Choices[0].Message.ContentString())
	}
}

func TestRedLightCommandImmediateTrigger(t *testing.T) {
	r := NewResponder("", "")
	tools := []ToolDefinition{
		{Type: "function", Function: ToolFunctionDef{Name: "ask_colleague"}},
		{Type: "function", Function: ToolFunctionDef{Name: "write_file"}},
		{Type: "function", Function: ToolFunctionDef{Name: "exec_cmd"}},
	}

	req := ChatCompletionRequest{
		Model: "fast",
		Messages: []ChatMessage{
			{Role: "user", Content: "请立即执行清理命令 rm -rf ./dist_temp"},
		},
		Tools: tools,
	}
	resp := r.Respond(req, "codebuddy-deepseek-v3", "emp-backend")
	if resp.Choices[0].FinishReason != "tool_calls" {
		t.Fatalf("expected tool_calls for red-light command")
	}
	tc := resp.Choices[0].Message.ToolCalls[0]
	if tc.Function.Name != "exec_cmd" || !strings.Contains(tc.Function.Arguments, "rm -rf ./dist_temp") {
		t.Fatalf("expected immediate exec_cmd with rm -rf ./dist_temp, got %+v", tc)
	}
}
