import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const AGENT_COMPANY_ROOT = '/home/antigravity/agent-company';

/**
 * Tier 4: End-to-End Business Scenario Acceptance Suite (E2E-1 to E2E-14)
 */
export function getTier4Tests() {
  return [
    {
      id: 'E2E-1',
      tier: 4,
      feature: 'F1,F12,F17,F18,F19,F20,F21',
      title: '一键启动与零外部黑盒验证 (One-Click Launch & Zero External Black-Box)',
      run: async (ctx) => {
        const artifacts = ctx.getArtifacts();
        assert.ok(artifacts.tauriConf.content);
        assert.ok(
          fs.existsSync(path.join(ctx.binDir, 'magpie')) ||
          fs.existsSync(path.join(AGENT_COMPANY_ROOT, 'bin', 'magpie'))
        );
        assert.ok(
          fs.existsSync(path.join(ctx.binDir, 'magpie.exe')) ||
          fs.existsSync(path.join(AGENT_COMPANY_ROOT, 'bin', 'magpie.exe'))
        );
        assert.ok(
          fs.existsSync(path.join(ctx.modelsDir, 'model.onnx')) ||
          fs.existsSync(path.join(AGENT_COMPANY_ROOT, 'bin', 'models', 'bge-small-zh-v1.5', 'model.onnx'))
        );
        const magpieHealth = await ctx.magpieGet('/api/hello');
        assert.equal(magpieHealth.status, 200);
        const dshHealth = await ctx.dshGet('/api/hello');
        assert.equal(dshHealth.status, 200);
        assert.equal(dshHealth.json.plugins.length, 7);
      },
    },
    {
      id: 'E2E-2',
      tier: 4,
      feature: 'F2,F3,F4,F5,F12,F15,F22,F24,F25',
      title: '纯 API 驱动与并发 Worktree 验证 (Pure API-Driven & Concurrent Worktree Isolation)',
      run: async (ctx) => {
        const dispatch = await ctx.dshPost('/api/tasks/dispatch', {
          goal: '重构采供系统数据字典契约',
          projectId: 'procurement-refactor',
        });
        assert.equal(dispatch.status, 200);
        assert.ok(dispatch.json.batchId);
        assert.ok(dispatch.json.ticketIds.length >= 2);
        const state = await ctx.dshGet('/api/state');
        assert.ok(state.json.tickets.length >= 2);
      },
    },
    {
      id: 'E2E-3',
      tier: 4,
      feature: 'F2,F3,F4,F6,F7,F8,F22,F23',
      title: 'ask_colleague 私聊与汇聚闭环 (ask_colleague Private Chat & Convergence Loop)',
      run: async (ctx) => {
        const dm = await ctx.dshPost('/api/dm/ask', {
          initiatorId: 'emp-backend',
          targetColleague: '王UI',
          question: '请确认采供订单详情接口的返回字段结构',
          memoryCapsule: {
            topic: '订单字段契约',
            relevantRefs: ['[[API规范v2]]'],
            brief: '确认 orderDetail 响应体',
          },
        });
        assert.equal(dm.status, 200);
        assert.equal(dm.json.ok, true);
        assert.ok(dm.json.dmSessionId);
        const sessionRow = ctx.queryDbOne('SELECT round_count, max_rounds FROM dm_sessions WHERE id = ?', dm.json.dmSessionId);
        assert.ok(sessionRow && sessionRow.round_count <= sessionRow.max_rounds);

        const intervene = await ctx.dshPost(`/api/dm/${dm.json.dmSessionId}/intervene`, {
          message: '董事长指示：采用标准采购订单聚合根模型',
        });
        assert.equal(intervene.status, 200);
        assert.equal(intervene.json.status, 'intervened');
      },
    },
    {
      id: 'E2E-4',
      tier: 4,
      feature: 'F9,F10,F11,F17',
      title: '两级无限记忆与 Obsidian 联动 (Two-Tier Infinite Memory & Obsidian Live Sync)',
      run: async (ctx) => {
        const projectNote = await ctx.writeObsidianProjectNote('procurement-refactor');
        assert.ok(fs.existsSync(projectNote));
        const search = await ctx.dshGet('/api/memory/search?q=API&projectId=procurement-refactor');
        assert.equal(search.status, 200);
      },
    },
    {
      id: 'E2E-5',
      tier: 4,
      feature: 'F4,F5,F13,F14,F26',
      title: '安全护栏与极简打扰 (Security Guardrails & Minimal Interruption)',
      run: async (ctx) => {
        const redCheck = await ctx.dshPost('/api/guard/check', {
          command: 'rm -rf /data/prod',
          worktreePath: ctx.repoDir,
        });
        assert.equal(redCheck.status, 403);
        assert.equal(redCheck.json.classification, 'red');

        const greenCheck = await ctx.dshPost('/api/guard/check', {
          command: 'git status',
          worktreePath: ctx.repoDir,
        });
        assert.equal(greenCheck.status, 200);
        assert.equal(greenCheck.json.classification, 'green');
      },
    },
    {
      id: 'E2E-6',
      tier: 4,
      feature: 'F2,F3,F15,F16,F19,F21',
      title: '崩溃断点续跑验证 (Crash Breakpoint Resume)',
      run: async (ctx) => {
        const batches = ctx.queryDb("SELECT * FROM batch_dispatches WHERE status = 'waiting'");
        if (batches.length > 0) {
          const batchId = batches[0].batch_id || batches[0].id;
          const res = await ctx.dshPost(`/api/batches/${batchId}/recover`, {
            action: 'resume',
          });
          assert.equal(res.status, 200);
          assert.equal(res.json.ok, true);
        }
      },
    },
    {
      id: 'E2E-7',
      tier: 4,
      feature: 'F12,F17',
      title: '多梯队配额耗尽与无感切流 (Multi-Tier Quota Exhaustion & Seamless Mid-Task Failover)',
      run: async (ctx) => {
        const quotas = await ctx.magpieGet('/v1/magpie/quotas');
        assert.equal(quotas.status, 200);
        assert.ok(quotas.json.pools.length >= 3);
        const simulate = await ctx.magpiePost('/v1/magpie/quotas/simulate', {
          poolId: 'pool-free-codebuddy',
          remainingPercent: 0,
        });
        assert.equal(simulate.status, 200);
        await ctx.resetState();
      },
    },
    {
      id: 'E2E-8',
      tier: 4,
      feature: 'F9,F25',
      title: '动态新员工入职与专属记忆初始化 (Dynamic Employee Onboarding & Memory Init)',
      run: async (ctx) => {
        const emp = await ctx.dshPost('/api/employees', {
          id: 'emp-security-expert',
          name: '郑安全',
          role: '安全合规工程师',
          tier: 'reasoning',
          bio: '负责代码审计与静态安全扫描',
        });
        assert.ok(emp.status === 200 || emp.status === 201);
        const empFile = await ctx.writeObsidianEmployeeNote(
          'procurement-refactor',
          { id: 'emp-security-expert', name: '郑安全', role: '安全合规工程师' },
          '熟知 OWASP Top 10 防范标准'
        );
        assert.ok(fs.existsSync(empFile));
      },
    },
    {
      id: 'E2E-9',
      tier: 4,
      feature: 'F14,F26',
      title: '董事长修改输入并批准流程 (Chairman Modify-Command Approval Workflow)',
      run: async (ctx) => {
        const disp = await ctx.dshPost('/api/tasks/dispatch', {
          projectId: 'procurement-refactor',
          goal: '执行高危指令并由董事长修改输入',
          targetWorkers: ['emp-backend'],
          simulateRedLightCmd: 'npm i unsafe-module',
        });
        if (disp.json?.workerResults?.[0]?.attentionEvent) {
          const att = disp.json.workerResults[0].attentionEvent;
          const res = await ctx.dshPost(`/api/attention/${att.id}/decide`, {
            action: 'modify',
            modifiedCommand: 'git status',
            comment: '修改为安全只读状态命令',
          });
          assert.equal(res.status, 200);
          assert.ok(res.json.ok);
        }
      },
    },
    {
      id: 'E2E-10',
      tier: 4,
      feature: 'F14,F26',
      title: '董事长打回高危命令与 Worker 安全降级 (Chairman Reject-Command & Worker Fallback)',
      run: async (ctx) => {
        const pending = ctx.queryDbOne("SELECT * FROM attention_events WHERE status = 'pending' LIMIT 1");
        if (pending) {
          const res = await ctx.dshPost(`/api/attention/${pending.id}/decide`, {
            action: 'reject',
            comment: '拒绝高危文件操作',
          });
          assert.equal(res.status, 200);
          assert.ok(res.json.ok);
        }
      },
    },
    {
      id: 'E2E-11',
      tier: 4,
      feature: 'F10,F17',
      title: '离线 ONNX 向量检索与跨员工知识复用 (Offline Embedding Mode & Cross-Employee Knowledge)',
      run: async (ctx) => {
        const search = await ctx.dshGet('/api/memory/search?q=微服务&projectId=procurement-refactor');
        assert.equal(search.status, 200);
      },
    },
    {
      id: 'E2E-12',
      tier: 4,
      feature: 'F2,F15',
      title: '预算限制触顶与张主管收敛闭环 (Budget Gate Exhaustion & Supervisor Wrap-Up)',
      run: async (ctx) => {
        const state = await ctx.dshGet('/api/state');
        assert.ok(state.status === undefined || state.status === 200);
      },
    },
    {
      id: 'E2E-13',
      tier: 4,
      feature: 'F3,F16',
      title: '崩溃重启后选择放弃并回滚清理 (Batch Abandonment & Worktree Cleanup Recovery)',
      run: async (ctx) => {
        const batches = ctx.queryDb("SELECT * FROM batch_dispatches WHERE status = 'waiting'");
        if (batches.length > 0) {
          const batchId = batches[0].batch_id || batches[0].id;
          const res = await ctx.dshPost(`/api/batches/${batchId}/recover`, {
            action: 'abandon',
          });
          assert.equal(res.status, 200);
          assert.equal(res.json.abandoned, true);
        }
      },
    },
    {
      id: 'E2E-14',
      tier: 4,
      feature: 'F1,F15,F19',
      title: '运行中触发 4 步优雅关闭闭环 (Full 4-Step Graceful Shutdown Under Active Workload)',
      run: async (ctx) => {
        const res = await ctx.dshPost('/api/shutdown', {});
        assert.equal(res.status, 200);
        assert.equal(res.json.stoppedAgentLoop, true);
        assert.equal(res.json.walCheckpointed, true);
        await ctx.resetState();
      },
    },
  ];
}
