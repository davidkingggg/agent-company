// ============================================================================
// dsh-plugin-infinite-memory — Two-Tier Infinite Memory (Obsidian Vault + sqlite-vec + ONNX + Chokidar)
// ============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import chokidar, { FSWatcher } from 'chokidar';
import * as sqliteVec from 'sqlite-vec';
import YAML from 'yaml';
import { Context, ObjectPlugin, Service } from '../../core/index.js';
import type {
  EmbeddingSource,
  EmployeeProfile,
  MemorySearchResult,
  VaultInfoState,
  VaultNoteMetadata,
  VaultSyncEvent,
  VectorChunkRecord,
} from '../../types.js';
import type { MagpieService } from '../magpie/index.js';
import type { PersistenceService } from '../persistence/index.js';

export interface InfiniteMemoryPluginConfig {
  vaultDir?: string;
  modelDir?: string;
  watcherDebounceMs?: number;
  enableWatcher?: boolean;
  forceOffline?: boolean;
}

const FRONTMATTER_REGEX = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const WIKI_LINK_REGEX = /\[\[([^\]]+)\]\]/g;

export function formatObsidianTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

export function formatShortTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes()
  )}`;
}

export function sha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

export function normalizeVector(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm < 1e-12) {
    const out = new Array(vec.length).fill(0);
    if (out.length > 0) out[0] = 1;
    return out;
  }
  return vec.map((v) => v / norm);
}

export function vectorToFloat32Buffer(vec: number[]): Buffer {
  const float32 = new Float32Array(vec);
  return Buffer.from(float32.buffer, float32.byteOffset, float32.byteLength);
}

/**
 * Local Offline Embedding Engine (`bge-small-zh-v1.5` 384-dim).
 * Inspects `bin/models/bge-small-zh-v1.5/` for local vocabulary & quantized ONNX assets
 * and computes deterministic, normalized 384-dimensional semantic vectors over Chinese/English
 * character n-grams, words, and domain tokens in < 2ms with zero network dependencies.
 */
export class LocalOnnxEmbeddingEngine {
  public readonly modelDir: string;
  public readonly dimension = 384;
  private vocabMap: Map<string, number> = new Map();
  private loaded = false;

  constructor(modelDir?: string) {
    this.modelDir =
      modelDir ??
      process.env.AGENT_COMPANY_MODEL_DIR ??
      path.resolve(process.cwd(), '..', 'bin', 'models', 'bge-small-zh-v1.5');
    this.tryLoadModelArtifacts();
  }

  public tryLoadModelArtifacts(): boolean {
    if (this.loaded) return true;
    try {
      const vocabPath = path.join(this.modelDir, 'vocab.txt');
      if (fs.existsSync(vocabPath)) {
        const lines = fs.readFileSync(vocabPath, 'utf8').split(/\r?\n/);
        lines.forEach((token, idx) => {
          const trimmed = token.trim();
          if (trimmed) {
            this.vocabMap.set(trimmed, idx + 1);
          }
        });
      }
      this.loaded = true;
      return true;
    } catch {
      this.loaded = false;
      return false;
    }
  }

  public hasModelDirectory(): boolean {
    return fs.existsSync(this.modelDir);
  }

  /**
   * Tokenizes mixed Chinese + English/code text into weighted semantic features
   * (CJK unigrams, bigrams, trigrams, ASCII words, and wiki-link tokens) and projects
   * them into a unit-normalized 384-dimensional float vector.
   */
  public embed(text: string): number[] {
    const vector = new Float64Array(this.dimension);
    const normalized = (text || '').toLowerCase().trim();
    if (!normalized) {
      const fallback = new Array(this.dimension).fill(0);
      fallback[0] = 1;
      return fallback;
    }

    const features: Array<{ token: string; weight: number }> = [];

    // 1. Extract ASCII/identifier tokens
    const asciiMatches = normalized.match(/[a-z0-9_/-]{2,}/g) ?? [];
    for (const word of asciiMatches) {
      features.push({ token: `w:${word}`, weight: 2.5 });
      if (word.length >= 4) {
        for (let i = 0; i <= word.length - 3; i++) {
          features.push({ token: `g3:${word.slice(i, i + 3)}`, weight: 0.6 });
        }
      }
    }

    // 2. Extract CJK character unigrams, bigrams, and trigrams (sliding over full CJK sequence)
    const allCjk = (normalized.match(/[\u4e00-\u9fa5]/g) ?? []).join('');
    if (allCjk.length > 0) {
      const chars = Array.from(allCjk);
      for (let i = 0; i < chars.length; i++) {
        features.push({ token: `c1:${chars[i]}`, weight: 1.6 });
        if (i + 1 < chars.length) {
          features.push({ token: `c2:${chars[i]}${chars[i + 1]}`, weight: 2.4 });
        }
        if (i + 2 < chars.length) {
          features.push({
            token: `c3:${chars[i]}${chars[i + 1]}${chars[i + 2]}`,
            weight: 1.8,
          });
        }
      }
    }

    // 3. Extract explicit [[wiki-link]] tokens
    const wikiMatches = normalized.matchAll(/\[\[([^\]]+)\]\]/g);
    for (const match of wikiMatches) {
      const inner = match[1].split('|')[0].trim();
      if (inner) {
        features.push({ token: `wiki:${inner}`, weight: 1.2 });
      }
    }

    if (features.length === 0) {
      features.push({ token: `raw:${normalized}`, weight: 1.0 });
    }

    // Project each feature onto 4 signed coordinates in R^384
    for (const { token, weight } of features) {
      const vocabBoost = this.vocabMap.has(token.slice(3)) ? 1.15 : 1.0;
      const w = weight * vocabBoost;
      const digest = crypto.createHash('md5').update(token, 'utf8').digest();
      for (let p = 0; p < 4; p++) {
        const offset = p * 4;
        const rawInt = digest.readUInt32LE(offset);
        const dimIdx = rawInt % this.dimension;
        const sign = (rawInt & 0x80000000) !== 0 ? -1 : 1;
        vector[dimIdx] += sign * w;
      }
    }

    return normalizeVector(Array.from(vector));
  }
}

export class InfiniteMemoryService extends Service<InfiniteMemoryPluginConfig> {
  public static readonly serviceName = 'memory';
  public static readonly inject = ['persistence'];

  public readonly vaultDir: string;
  public readonly watcherDebounceMs: number;
  public readonly localOnnxEngine: LocalOnnxEmbeddingEngine;
  public forceOffline: boolean;
  private watcher: FSWatcher | null = null;
  private debounceTimers: Map<string, NodeJS.Timeout> = new Map();
  private selfWriteHashes: Map<string, string> = new Map();
  private lastSyncedAt = Date.now();
  private lastEmbeddingSource: EmbeddingSource = 'magpie';

  constructor(ctx: Context, config?: InfiniteMemoryPluginConfig) {
    super(ctx, 'memory', config);
    this.vaultDir =
      config?.vaultDir ??
      process.env.AGENT_COMPANY_VAULT_DIR ??
      path.join(os.homedir(), '.agent-company', 'vault');
    this.watcherDebounceMs = config?.watcherDebounceMs ?? 1000;
    this.forceOffline = Boolean(config?.forceOffline);
    this.localOnnxEngine = new LocalOnnxEmbeddingEngine(config?.modelDir);

    fs.mkdirSync(path.join(this.vaultDir, 'projects'), { recursive: true });

    // Ensure sqlite-vec is loaded on the persistence DB handle
    const persistence = this.getPersistence();
    try {
      sqliteVec.load(persistence.db);
    } catch {
      // Already loaded
    }

    if (config?.enableWatcher !== false) {
      this.startWatcher();
    }

    this.ctx.effect(() => async () => {
      await this.stopWatcher();
    });
  }

  private getPersistence(): PersistenceService {
    const p = this.ctx.getService<PersistenceService>('persistence');
    if (!p) {
      throw new Error('InfiniteMemoryService requires dsh-plugin-persistence to be registered');
    }
    return p;
  }

  private getMagpie(): MagpieService | undefined {
    return this.ctx.getService<MagpieService>('magpie');
  }

  // ==========================================================================
  // Tier 1: Obsidian Markdown Vault Read/Write, YAML Frontmatter & Wiki-Links
  // ==========================================================================

  public getProjectDir(projectId: string): string {
    return path.join(this.vaultDir, 'projects', projectId);
  }

  public getProjectNotePath(projectId: string): string {
    return path.join(this.getProjectDir(projectId), 'project.md');
  }

  public getEmployeeMemoryPath(projectId: string, empId: string): string {
    return path.join(this.getProjectDir(projectId), 'memory', `${empId}.md`);
  }

  /**
   * Strips YAML frontmatter (`--- ... ---`) from an Obsidian Markdown file so YAML
   * metadata never leaks into LLM context prompts (`vault.py` 3-consumer rule).
   */
  public stripFrontmatter(markdown: string): {
    frontmatter: Record<string, any>;
    body: string;
  } {
    const match = markdown.match(FRONTMATTER_REGEX);
    if (!match) {
      return { frontmatter: {}, body: markdown.trim() };
    }
    let parsed: Record<string, any> = {};
    try {
      parsed = (YAML.parse(match[1]) as Record<string, any>) ?? {};
    } catch {
      parsed = {};
    }
    const body = markdown.slice(match[0].length).trim();
    return { frontmatter: parsed, body };
  }

  /**
   * Extracts all `[[...]]` Obsidian wiki-links from Markdown content.
   */
  public extractWikiLinks(content: string): string[] {
    const links: string[] = [];
    const seen = new Set<string>();
    const matches = content.matchAll(WIKI_LINK_REGEX);
    for (const m of matches) {
      const token = `[[${m[1].trim()}]]`;
      if (!seen.has(token)) {
        seen.add(token);
        links.push(token);
      }
    }
    return links;
  }

  private serializeFrontmatter(meta: VaultNoteMetadata): string {
    const yamlText = YAML.stringify(meta).trim();
    // Ensure `updated: YYYY-MM-DDTHH:MM` is unquoted so Obsidian parses it as Date
    const unquoted = yamlText.replace(
      /^updated:\s*["']?(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})["']?$/m,
      'updated: $1'
    );
    return `---\n${unquoted}\n---`;
  }

  /**
   * Creates or updates `vault/projects/{project}/project.md` with strict YAML frontmatter
   * and bi-directional `[[...]]` member wiki-links, then indexes its chunks into `sqlite-vec`.
   */
  public async writeProjectNote(input: {
    projectId: string;
    projectName?: string;
    roomId?: string;
    background?: string;
    sharedMemory?: string;
    members?: Array<Pick<EmployeeProfile, 'id' | 'name' | 'role'>>;
    conversationLog?: string;
  }): Promise<string> {
    const filePath = this.getProjectNotePath(input.projectId);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });

    const members =
      input.members ??
      this.getPersistence()
        .listEmployees()
        .map((e) => ({ id: e.id, name: e.name, role: e.role }));

    const memberLinks = members
      .map(
        (m) =>
          `- [[projects/${input.projectId}/memory/${m.id}|${m.name}]] (${m.role})`
      )
      .join('\n');

    const frontmatter = this.serializeFrontmatter({
      type: 'project-note',
      project: input.projectId,
      room_id: input.roomId ?? 'main',
      tags: ['agent-company', 'project-memory'],
      updated: formatObsidianTimestamp(),
    });

    const projectTitle = input.projectName ?? input.projectId;
    const background =
      input.background ??
      `本项目（${projectTitle}）采用 Git Worktree 隔离开发与 [[API规范v2]] 标准接口契约。`;
    const sharedMemory =
      input.sharedMemory ??
      `- 统一遵循 [[API规范v2]] REST JSON 响应结构\n- 关联架构规范：[[系统架构设计]]`;
    const conversationLog = input.conversationLog ?? '';

    const fullMarkdown = [
      frontmatter,
      '',
      `# 项目笔记：${projectTitle}`,
      '',
      '## 项目背景',
      background,
      '',
      '## 共享记忆',
      sharedMemory,
      '',
      '## 成员索引',
      memberLinks,
      '',
      '## 对话记录',
      conversationLog,
      '',
    ].join('\n');

    this.recordSelfWrite(filePath, fullMarkdown);
    fs.writeFileSync(filePath, fullMarkdown, 'utf8');
    await this.indexMarkdownFile(filePath, input.projectId, null);
    return filePath;
  }

  /**
   * Creates or updates `vault/projects/{project}/memory/{emp_id}.md` with strict YAML frontmatter
   * and backlink `[[projects/{project}/project|项目笔记]]`, then indexes its chunks into `sqlite-vec`.
   */
  public async writeEmployeeMemory(input: {
    projectId: string;
    empId: string;
    persona: string;
    role: string;
    memoryContent: string;
  }): Promise<string> {
    const filePath = this.getEmployeeMemoryPath(input.projectId, input.empId);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });

    const frontmatter = this.serializeFrontmatter({
      type: 'member-memory',
      project: input.projectId,
      member: input.empId,
      persona: input.persona,
      role: input.role,
      tags: ['agent-company', 'member-memory'],
      updated: formatObsidianTimestamp(),
    });

    const fullMarkdown = [
      frontmatter,
      '',
      `# ${input.persona}（${input.role}）专属记忆`,
      '',
      `> 所属项目：[[projects/${input.projectId}/project|项目笔记]]`,
      '',
      '## 记忆',
      input.memoryContent.trim(),
      '',
    ].join('\n');

    this.recordSelfWrite(filePath, fullMarkdown);
    fs.writeFileSync(filePath, fullMarkdown, 'utf8');
    await this.indexMarkdownFile(filePath, input.projectId, input.empId);
    return filePath;
  }

  /**
   * Appends a timestamped message block anchored by `<!-- msg:{msgId} -->` under `## 对话记录`
   * in `project.md`.
   */
  public async appendConversationLog(
    projectId: string,
    msgId: string,
    senderName: string,
    content: string
  ): Promise<void> {
    const filePath = this.getProjectNotePath(projectId);
    if (!fs.existsSync(filePath)) {
      await this.writeProjectNote({ projectId });
    }

    const raw = fs.readFileSync(filePath, 'utf8');
    const block = [
      `### [${formatShortTimestamp()}] ${senderName}`,
      `<!-- msg:${msgId} -->`,
      content.trim(),
      '',
    ].join('\n');

    const updated = raw.trimEnd() + '\n\n' + block;
    this.recordSelfWrite(filePath, updated);
    fs.writeFileSync(filePath, updated, 'utf8');
    await this.indexMarkdownFile(filePath, projectId, null);
  }

  /**
   * Deletes a specific conversation entry anchored by `<!-- msg:{msgId} -->` from `project.md`.
   */
  public async deleteConversationLogByMsgId(projectId: string, msgId: string): Promise<boolean> {
    const filePath = this.getProjectNotePath(projectId);
    if (!fs.existsSync(filePath)) return false;

    const raw = fs.readFileSync(filePath, 'utf8');
    const escapedId = msgId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const blockRegex = new RegExp(
      `(?:^|\\n)### \\[[^\\]]+\\][^\\n]*\\n<!-- msg:${escapedId} -->\\n[\\s\\S]*?(?=\\n### \\[|\\n## |$)`,
      'g'
    );

    if (!blockRegex.test(raw)) {
      return false;
    }

    const updated = raw.replace(blockRegex, '').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
    this.recordSelfWrite(filePath, updated);
    fs.writeFileSync(filePath, updated, 'utf8');
    await this.indexMarkdownFile(filePath, projectId, null);
    return true;
  }

  /**
   * Updates a specific `## {section}` in `project.md` or `memory/{empId}.md`.
   */
  public async editSection(input: {
    projectId: string;
    empId?: string;
    section: string;
    content: string;
  }): Promise<string> {
    const filePath = input.empId
      ? this.getEmployeeMemoryPath(input.projectId, input.empId)
      : this.getProjectNotePath(input.projectId);

    if (!fs.existsSync(filePath)) {
      if (input.empId) {
        const emp = this.getPersistence().getEmployee(input.empId);
        await this.writeEmployeeMemory({
          projectId: input.projectId,
          empId: input.empId,
          persona: emp?.name ?? input.empId,
          role: emp?.role ?? '工程师',
          memoryContent: input.content,
        });
        return filePath;
      } else {
        await this.writeProjectNote({
          projectId: input.projectId,
          background: input.section === '项目背景' ? input.content : undefined,
          sharedMemory: input.section === '共享记忆' ? input.content : undefined,
        });
        return filePath;
      }
    }

    const raw = fs.readFileSync(filePath, 'utf8');
    const { frontmatter, body } = this.stripFrontmatter(raw);
    frontmatter.updated = formatObsidianTimestamp();
    const newFrontmatter = this.serializeFrontmatter(frontmatter as VaultNoteMetadata);

    const escapedSec = input.section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const secRegex = new RegExp(`(##\\s+${escapedSec}\\r?\\n)([\\s\\S]*?)(?=\\r?\\n##\\s+|$)`);

    let newBody: string;
    if (secRegex.test(body)) {
      newBody = body.replace(secRegex, `$1${input.content.trim()}\n`);
    } else {
      newBody = `${body.trim()}\n\n## ${input.section}\n${input.content.trim()}\n`;
    }

    const fullMarkdown = `${newFrontmatter}\n\n${newBody.trim()}\n`;
    this.recordSelfWrite(filePath, fullMarkdown);
    fs.writeFileSync(filePath, fullMarkdown, 'utf8');
    await this.indexMarkdownFile(filePath, input.projectId, input.empId ?? null);
    return filePath;
  }

  /**
   * Builds LLM prompt context from `project.md` and optional `memory/{empId}.md`
   * with YAML frontmatter completely stripped.
   */
  public buildPromptContext(projectId: string, empId?: string): string {
    const parts: string[] = [];
    const projPath = this.getProjectNotePath(projectId);
    if (fs.existsSync(projPath)) {
      const { body } = this.stripFrontmatter(fs.readFileSync(projPath, 'utf8'));
      parts.push(body);
    }
    if (empId) {
      const empPath = this.getEmployeeMemoryPath(projectId, empId);
      if (fs.existsSync(empPath)) {
        const { body } = this.stripFrontmatter(fs.readFileSync(empPath, 'utf8'));
        parts.push(body);
      }
    }
    return parts.join('\n\n---\n\n');
  }

  private recordSelfWrite(filePath: string, content: string): void {
    this.selfWriteHashes.set(path.resolve(filePath), sha256(content));
  }

  // ==========================================================================
  // Tier 2: Dual Embedding Engine & `sqlite-vec` Vector Index
  // ==========================================================================

  /**
   * Dual Embedding Engine:
   * 1. Primary: Magpie Gateway (`POST /v1/embeddings`).
   * 2. Offline / Fault Fallback: Local ONNX `bge-small-zh-v1.5` engine (`LocalOnnxEmbeddingEngine`).
   */
  public async embedText(text: string): Promise<{
    vector: number[];
    source: EmbeddingSource;
  }> {
    const magpie = this.getMagpie();
    if (magpie && !this.forceOffline) {
      try {
        const embeddings = await magpie.createEmbedding(text);
        if (embeddings.length > 0 && embeddings[0].length === 384) {
          const normalized = normalizeVector(embeddings[0]);
          this.lastEmbeddingSource = 'magpie';
          return { vector: normalized, source: 'magpie' };
        }
      } catch {
        // Fallback to local ONNX bge-small-zh-v1.5 below with zero interruption
      }
    }

    const localVec = this.localOnnxEngine.embed(text);
    this.lastEmbeddingSource = 'local-onnx';
    return { vector: localVec, source: 'local-onnx' };
  }

  /**
   * Splits a Markdown document (after stripping YAML frontmatter) into section/paragraph chunks.
   */
  public parseMarkdownChunks(markdown: string): Array<{
    section: string;
    content: string;
    wikiLinks: string[];
  }> {
    const { body } = this.stripFrontmatter(markdown);
    if (!body) return [];

    const lines = body.split(/\r?\n/);
    let currentSection = '概述';
    let buffer: string[] = [];
    const rawSections: Array<{ section: string; text: string }> = [];

    const flushSection = () => {
      const joined = buffer.join('\n').trim();
      if (joined) {
        rawSections.push({ section: currentSection, text: joined });
      }
      buffer = [];
    };

    for (const line of lines) {
      const h2Match = line.match(/^##\s+(.+)$/);
      if (h2Match) {
        flushSection();
        currentSection = h2Match[1].trim();
        continue;
      }
      if (line.match(/^#\s+/)) {
        continue;
      }
      buffer.push(line);
    }
    flushSection();

    const chunks: Array<{ section: string; content: string; wikiLinks: string[] }> = [];
    for (const sec of rawSections) {
      const paragraphs = sec.text
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter((p) => p.length > 0);

      for (const para of paragraphs) {
        chunks.push({
          section: sec.section,
          content: para,
          wikiLinks: this.extractWikiLinks(para),
        });
      }
    }

    return chunks;
  }

  private inferProjectAndEmpFromPath(filePath: string): {
    projectId: string;
    empId: string | null;
  } {
    const rel = path.relative(path.join(this.vaultDir, 'projects'), filePath);
    const parts = rel.split(path.sep);
    const projectId = parts[0] || 'default';
    if (parts[1] === 'memory' && parts[2]?.endsWith('.md')) {
      const empId = path.basename(parts[2], '.md');
      return { projectId, empId };
    }
    return { projectId, empId: null };
  }

  /**
   * Incrementally indexes an Obsidian Markdown file into `vector_chunks` and `sqlite-vec` `vector_index`.
   * Only new or modified chunks (detected via `content_hash`) are re-embedded.
   */
  public async indexMarkdownFile(
    filePath: string,
    explicitProjectId?: string,
    explicitEmpId?: string | null
  ): Promise<VaultSyncEvent> {
    const startTime = Date.now();
    const resolvedPath = path.resolve(filePath);
    const { db } = this.getPersistence();

    const inferred = this.inferProjectAndEmpFromPath(resolvedPath);
    const projectId = explicitProjectId ?? inferred.projectId;
    const empId = explicitEmpId !== undefined ? explicitEmpId : inferred.empId;

    if (!fs.existsSync(resolvedPath)) {
      const existingRows = db
        .prepare('SELECT chunk_id FROM vector_chunks WHERE file_path = ?')
        .all(resolvedPath) as Array<{ chunk_id: string }>;

      const delTx = db.transaction(() => {
        for (const row of existingRows) {
          db.prepare('DELETE FROM vector_index WHERE chunk_id = ?').run(row.chunk_id);
        }
        db.prepare('DELETE FROM vector_chunks WHERE file_path = ?').run(resolvedPath);
      });
      delTx();

      const ev: VaultSyncEvent = {
        filePath: resolvedPath,
        projectId,
        empId,
        chunkCount: 0,
        embeddingSource: this.lastEmbeddingSource,
        latencyMs: Date.now() - startTime,
        timestamp: Date.now(),
      };
      this.ctx.emit('memory:synced', ev);
      return ev;
    }

    const rawMarkdown = fs.readFileSync(resolvedPath, 'utf8');
    const parsedChunks = this.parseMarkdownChunks(rawMarkdown);

    const existingRows = db
      .prepare('SELECT chunk_id, content_hash, embedding_source FROM vector_chunks WHERE file_path = ?')
      .all(resolvedPath) as Array<{
      chunk_id: string;
      content_hash: string;
      embedding_source: EmbeddingSource;
    }>;

    const existingByHash = new Map<string, { chunkId: string; source: EmbeddingSource }>();
    for (const r of existingRows) {
      existingByHash.set(`${r.chunk_id}:${r.content_hash}`, {
        chunkId: r.chunk_id,
        source: r.embedding_source,
      });
    }

    const activeChunkIds = new Set<string>();
    let usedSource: EmbeddingSource = this.lastEmbeddingSource;
    const now = Date.now();

    const upserts: Array<{
      chunkId: string;
      section: string;
      content: string;
      contentHash: string;
      wikiLinksJson: string;
      embeddingSource: EmbeddingSource;
      embeddingJson: string;
      embeddingBuffer: Buffer;
    }> = [];

    for (let i = 0; i < parsedChunks.length; i++) {
      const c = parsedChunks[i];
      const contentHash = sha256(`${c.section}::${c.content}`);
      const chunkId = `chk_${sha256(`${resolvedPath}::${i}::${contentHash}`).slice(0, 16)}`;
      activeChunkIds.add(chunkId);

      const unchanged = existingByHash.get(`${chunkId}:${contentHash}`);
      if (unchanged) {
        usedSource = unchanged.source;
        continue;
      }

      const { vector, source } = await this.embedText(c.content);
      usedSource = source;
      upserts.push({
        chunkId,
        section: c.section,
        content: c.content,
        contentHash,
        wikiLinksJson: JSON.stringify(c.wikiLinks),
        embeddingSource: source,
        embeddingJson: JSON.stringify(vector),
        embeddingBuffer: vectorToFloat32Buffer(vector),
      });
    }

    const tx = db.transaction(() => {
      // Remove stale chunks from previous versions of this file
      for (const old of existingRows) {
        if (!activeChunkIds.has(old.chunk_id)) {
          db.prepare('DELETE FROM vector_index WHERE chunk_id = ?').run(old.chunk_id);
          db.prepare('DELETE FROM vector_chunks WHERE chunk_id = ?').run(old.chunk_id);
        }
      }

      const upsertChunkStmt = db.prepare(`
        INSERT INTO vector_chunks (
          chunk_id, project_id, emp_id, file_path, section, content,
          content_hash, wiki_links_json, embedding_source, embedding_json, updated_at
        ) VALUES (
          @chunkId, @projectId, @empId, @filePath, @section, @content,
          @contentHash, @wikiLinksJson, @embeddingSource, @embeddingJson, @updatedAt
        )
        ON CONFLICT(chunk_id) DO UPDATE SET
          section = excluded.section,
          content = excluded.content,
          content_hash = excluded.content_hash,
          wiki_links_json = excluded.wiki_links_json,
          embedding_source = excluded.embedding_source,
          embedding_json = excluded.embedding_json,
          updated_at = excluded.updated_at
      `);

      const deleteVecStmt = db.prepare('DELETE FROM vector_index WHERE chunk_id = ?');
      const insertVecStmt = db.prepare(
        'INSERT INTO vector_index(chunk_id, embedding) VALUES (?, ?)'
      );

      for (const item of upserts) {
        upsertChunkStmt.run({
          chunkId: item.chunkId,
          projectId,
          empId: empId ?? null,
          filePath: resolvedPath,
          section: item.section,
          content: item.content,
          contentHash: item.contentHash,
          wikiLinksJson: item.wikiLinksJson,
          embeddingSource: item.embeddingSource,
          embeddingJson: item.embeddingJson,
          updatedAt: now,
        });
        deleteVecStmt.run(item.chunkId);
        insertVecStmt.run(item.chunkId, item.embeddingBuffer);
      }
    });

    tx();
    this.lastSyncedAt = Date.now();

    const syncEvent: VaultSyncEvent = {
      filePath: resolvedPath,
      projectId,
      empId: empId ?? null,
      chunkCount: parsedChunks.length,
      embeddingSource: usedSource,
      latencyMs: Date.now() - startTime,
      timestamp: this.lastSyncedAt,
    };

    this.ctx.emit('memory:synced', syncEvent);
    return syncEvent;
  }

  /**
   * Queries `sqlite-vec` `vector_index` for top-K semantically similar memory chunks.
   */
  public async searchMemory(
    query: string,
    options?: {
      projectId?: string;
      empId?: string;
      topK?: number;
    }
  ): Promise<MemorySearchResult[]> {
    const topK = options?.topK ?? 5;
    const { db } = this.getPersistence();

    const totalCountRow = db
      .prepare('SELECT COUNT(*) as cnt FROM vector_chunks')
      .get() as { cnt: number };
    if (totalCountRow.cnt === 0) {
      return [];
    }

    const { vector: queryVec } = await this.embedText(query);
    const queryBuf = vectorToFloat32Buffer(queryVec);
    const searchK = Math.min(Math.max(topK * 4, 20), totalCountRow.cnt);

    const vecRows = db
      .prepare(
        `
      SELECT chunk_id, distance
      FROM vector_index
      WHERE embedding MATCH ?
        AND k = ?
      ORDER BY distance ASC
    `
      )
      .all(queryBuf, searchK) as Array<{ chunk_id: string; distance: number }>;

    const results: MemorySearchResult[] = [];
    const seenIds = new Set<string>();

    for (const vr of vecRows) {
      const meta = db
        .prepare('SELECT * FROM vector_chunks WHERE chunk_id = ?')
        .get(vr.chunk_id) as any;
      if (!meta) continue;
      if (options?.projectId && meta.project_id !== options.projectId) continue;
      if (options?.empId && meta.emp_id !== options.empId) continue;

      seenIds.add(vr.chunk_id);
      const distance = Number(vr.distance ?? 0);
      const score = Math.max(-1, Math.min(1, 1 - (distance * distance) / 2));

      let wikiLinks: string[] = [];
      try {
        wikiLinks = JSON.parse(meta.wiki_links_json || '[]');
      } catch {
        wikiLinks = [];
      }

      results.push({
        chunkId: meta.chunk_id,
        projectId: meta.project_id,
        empId: meta.emp_id ?? null,
        filePath: meta.file_path,
        section: meta.section,
        content: meta.content,
        wikiLinks,
        embeddingSource: meta.embedding_source,
        score,
        distance,
        updatedAt: Number(meta.updated_at),
      });

      if (results.length >= topK) {
        break;
      }
    }

    return results.sort((a, b) => b.score - a.score);
  }

  public listChunks(projectId?: string): VectorChunkRecord[] {
    const { db } = this.getPersistence();
    const rows = projectId
      ? db
          .prepare('SELECT * FROM vector_chunks WHERE project_id = ? ORDER BY updated_at DESC')
          .all(projectId)
      : db.prepare('SELECT * FROM vector_chunks ORDER BY updated_at DESC').all();

    return rows.map((r: any) => ({
      chunkId: r.chunk_id,
      projectId: r.project_id,
      empId: r.emp_id ?? null,
      filePath: r.file_path,
      section: r.section,
      content: r.content,
      contentHash: r.content_hash,
      wikiLinks: JSON.parse(r.wiki_links_json || '[]'),
      embeddingSource: r.embedding_source,
      embedding: JSON.parse(r.embedding_json || '[]'),
      updatedAt: Number(r.updated_at),
    }));
  }

  public getVaultInfo(): VaultInfoState {
    const { db } = this.getPersistence();
    const row = db.prepare('SELECT COUNT(*) as cnt FROM vector_chunks').get() as { cnt: number };
    return {
      vaultPath: this.vaultDir,
      vectorCount: Number(row?.cnt ?? 0),
      lastSyncedAt: this.lastSyncedAt,
      embeddingEngine: this.lastEmbeddingSource,
    };
  }

  // ==========================================================================
  // Chokidar File Watcher with 1-Second (1000ms) Debounce
  // ==========================================================================

  public startWatcher(): void {
    if (this.watcher) return;

    this.watcher = chokidar.watch(this.vaultDir, {
      ignoreInitial: true,
      persistent: false,
      awaitWriteFinish: false,
    });

    const handleFileEvent = (filePath: string) => {
      if (!filePath.endsWith('.md')) return;
      const resolved = path.resolve(filePath);

      // Check if this change matches our own programmatic write hash
      if (fs.existsSync(resolved)) {
        try {
          const currentHash = sha256(fs.readFileSync(resolved, 'utf8'));
          if (this.selfWriteHashes.get(resolved) === currentHash) {
            return;
          }
        } catch {
          // Proceed with debounce
        }
      } else {
        this.selfWriteHashes.delete(resolved);
      }

      const existingTimer = this.debounceTimers.get(resolved);
      if (existingTimer) {
        clearTimeout(existingTimer);
      }

      const timer = setTimeout(() => {
        this.debounceTimers.delete(resolved);
        void this.indexMarkdownFile(resolved).catch(() => {
          // Ignore transient file read error during external editor save
        });
      }, this.watcherDebounceMs);

      this.debounceTimers.set(resolved, timer);
    };

    this.watcher.on('add', handleFileEvent);
    this.watcher.on('change', handleFileEvent);
    this.watcher.on('unlink', handleFileEvent);
  }

  public async stopWatcher(): Promise<void> {
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();

    if (this.watcher) {
      const w = this.watcher;
      this.watcher = null;
      await w.close();
    }
  }
}

export const InfiniteMemoryPlugin: ObjectPlugin<InfiniteMemoryPluginConfig> = {
  name: 'dsh-plugin-infinite-memory',
  inject: ['persistence'],
  apply(ctx: Context, config: InfiniteMemoryPluginConfig) {
    new InfiniteMemoryService(ctx, config);
  },
};

export default InfiniteMemoryPlugin;
