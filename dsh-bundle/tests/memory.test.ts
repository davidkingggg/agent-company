import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Context } from '../src/core/index.js';
import { MagpiePlugin } from '../src/plugins/magpie/index.js';
import {
  InfiniteMemoryPlugin,
  InfiniteMemoryService,
  LocalOnnxEmbeddingEngine,
} from '../src/plugins/memory/index.js';
import { PersistencePlugin } from '../src/plugins/persistence/index.js';
import type { VaultSyncEvent } from '../src/types.js';

describe('dsh-plugin-infinite-memory (src/plugins/memory/index.ts)', () => {
  let tmpDir: string;
  let dbPath: string;
  let vaultDir: string;
  let ctx: Context;
  let memory: InfiniteMemoryService;
  let mockServer: http.Server;
  let magpieUrl: string;
  let magpieReturn503 = false;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-memory-test-'));
    dbPath = path.join(tmpDir, 'company.sqlite');
    vaultDir = path.join(tmpDir, 'vault');
    magpieReturn503 = false;

    const localEngine = new LocalOnnxEmbeddingEngine();
    mockServer = http.createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/v1/embeddings') {
        let raw = '';
        req.on('data', (chunk) => (raw += chunk));
        req.on('end', () => {
          if (magpieReturn503) {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Cloud embedding offline' }));
            return;
          }
          const body = JSON.parse(raw || '{}');
          const inputs = Array.isArray(body.input) ? body.input : [body.input];
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              object: 'list',
              data: inputs.map((text: string, idx: number) => ({
                object: 'embedding',
                index: idx,
                embedding: localEngine.embed(String(text)),
              })),
            })
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (mockServer.address() as { port: number }).port;
    magpieUrl = `http://127.0.0.1:${port}/v1`;

    ctx = new Context();
    ctx.plugin(PersistencePlugin, { dbPath });
    ctx.plugin(MagpiePlugin, { magpieBaseUrl: magpieUrl });
    ctx.plugin(InfiniteMemoryPlugin, {
      vaultDir,
      watcherDebounceMs: 120,
      enableWatcher: true,
    });
    await ctx.start();
    memory = ctx.memory as InfiniteMemoryService;
  });

  afterEach(async () => {
    await ctx.stop();
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('writes Tier-1 Obsidian Markdown notes with valid YAML frontmatter, [[...]] wiki-links, and strips frontmatter for LLM prompts', async () => {
    const projectNotePath = await memory.writeProjectNote({
      projectId: 'procurement-refactor',
      roomId: 'main',
      background: '重构采供系统，引入 [[API规范v2]] 与 [[JWT鉴权方案]]。',
      sharedMemory: '- 后端与前端统一遵循 [[API规范v2]] REST JSON 契约',
    });

    expect(fs.existsSync(projectNotePath)).toBe(true);
    const rawProjectMd = fs.readFileSync(projectNotePath, 'utf8');
    expect(rawProjectMd).toMatch(/^---\ntype: project-note\n/);
    expect(rawProjectMd).toContain('project: procurement-refactor');
    expect(rawProjectMd).toContain('[[projects/procurement-refactor/memory/emp-backend|李后端]]');

    const empMemoryPath = await memory.writeEmployeeMemory({
      projectId: 'procurement-refactor',
      empId: 'emp-backend',
      persona: '李后端',
      role: '高级后端工程师',
      memoryContent: '已完成采供平台 Token 鉴权中间件，参考 [[API规范v2]] 与 [[数据库索引优化]]。',
    });

    expect(fs.existsSync(empMemoryPath)).toBe(true);
    const rawEmpMd = fs.readFileSync(empMemoryPath, 'utf8');
    expect(rawEmpMd).toMatch(/^---\ntype: member-memory\n/);
    expect(rawEmpMd).toContain('member: emp-backend');
    expect(rawEmpMd).toContain('> 所属项目：[[projects/procurement-refactor/project|项目笔记]]');

    // Verify stripFrontmatter() completely strips YAML frontmatter so it never leaks into LLM prompts
    const stripped = memory.stripFrontmatter(rawEmpMd);
    expect(stripped.frontmatter.type).toBe('member-memory');
    expect(stripped.frontmatter.persona).toBe('李后端');
    expect(stripped.body).not.toContain('type: member-memory');
    expect(stripped.body).toContain('已完成采供平台 Token 鉴权中间件');

    const promptContext = memory.buildPromptContext('procurement-refactor', 'emp-backend');
    expect(promptContext).not.toContain('type: project-note');
    expect(promptContext).not.toContain('type: member-memory');
    expect(promptContext).toContain('[[API规范v2]]');

    // Verify <!-- msg:{id} --> conversation log anchor append and delete
    await memory.appendConversationLog(
      'procurement-refactor',
      'msg-9001',
      '张主管',
      '请李后端与王UI对齐接口'
    );
    expect(fs.readFileSync(projectNotePath, 'utf8')).toContain('<!-- msg:msg-9001 -->');

    const deleted = await memory.deleteConversationLogByMsgId('procurement-refactor', 'msg-9001');
    expect(deleted).toBe(true);
    expect(fs.readFileSync(projectNotePath, 'utf8')).not.toContain('<!-- msg:msg-9001 -->');
  });

  it('indexes chunks in sqlite-vec vector_index with Magpie primary and seamlessly falls back to LocalOnnxEmbeddingEngine on HTTP 503', async () => {
    // 1. Index using primary Magpie /v1/embeddings
    await memory.writeEmployeeMemory({
      projectId: 'procurement-refactor',
      empId: 'emp-backend',
      persona: '李后端',
      role: '高级后端工程师',
      memoryContent: '采供平台 Token 鉴权模块采用 [[API规范v2]] 双重签名校验。',
    });

    const primaryResults = await memory.searchMemory('采供平台 Token 鉴权', {
      projectId: 'procurement-refactor',
    });
    expect(primaryResults.length).toBeGreaterThanOrEqual(1);
    expect(primaryResults[0].embeddingSource).toBe('magpie');
    expect(primaryResults[0].wikiLinks).toContain('[[API规范v2]]');
    expect(primaryResults[0].score).toBeGreaterThan(0.5);

    // 2. Simulate Magpie /v1/embeddings returning HTTP 503 (offline fallback to LocalOnnxEmbeddingEngine)
    magpieReturn503 = true;

    await memory.writeEmployeeMemory({
      projectId: 'procurement-refactor',
      empId: 'emp-frontend',
      persona: '王UI',
      role: 'UI/前端工程师',
      memoryContent: '前端采购审批单滑出抽屉组件已完成，对接 [[前端设计规范]] 与表单状态校验。',
    });

    const offlineResults = await memory.searchMemory('采购审批单滑出抽屉组件', {
      projectId: 'procurement-refactor',
    });
    expect(offlineResults.length).toBeGreaterThanOrEqual(1);
    expect(offlineResults[0].empId).toBe('emp-frontend');
    expect(offlineResults[0].embeddingSource).toBe('local-onnx');
    expect(offlineResults[0].wikiLinks).toContain('[[前端设计规范]]');
    expect(offlineResults[0].score).toBeGreaterThan(0.5);
  });

  it('detects manual external edits in Obsidian Vault via chokidar watcher and incrementally updates vector_index', async () => {
    const empPath = await memory.writeEmployeeMemory({
      projectId: 'procurement-refactor',
      empId: 'emp-qa',
      persona: '赵QA',
      role: '测试工程师',
      memoryContent: '初始测试记录：完成登录接口冒烟测试。',
    });

    // Wait briefly for watcher to settle on the directory
    await new Promise((r) => setTimeout(r, 150));

    const syncedPromise = new Promise<VaultSyncEvent>((resolve) => {
      ctx.once('memory:synced', (ev: VaultSyncEvent) => {
        if (path.resolve(ev.filePath) === path.resolve(empPath)) {
          resolve(ev);
        }
      });
    });

    // Simulate a human editing the Markdown file directly in Obsidian
    const currentText = fs.readFileSync(empPath, 'utf8');
    const manuallyEdited =
      currentText +
      '\n\n新增端到端压测结论：高并发库存扣减锁通过 [[压测报告v3]] 验收。\n';
    fs.writeFileSync(empPath, manuallyEdited, 'utf8');

    const syncEvent = await syncedPromise;
    expect(syncEvent.projectId).toBe('procurement-refactor');
    expect(syncEvent.empId).toBe('emp-qa');
    expect(syncEvent.chunkCount).toBeGreaterThanOrEqual(2);

    const searchHits = await memory.searchMemory('高并发库存扣减锁 压测报告v3', {
      projectId: 'procurement-refactor',
    });
    expect(searchHits.length).toBeGreaterThanOrEqual(1);
    expect(searchHits[0].content).toContain('高并发库存扣减锁');
    expect(searchHits[0].wikiLinks).toContain('[[压测报告v3]]');
  });
});
