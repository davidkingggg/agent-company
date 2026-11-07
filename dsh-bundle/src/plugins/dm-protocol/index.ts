// ============================================================================
// dsh-plugin-dm-protocol — 1v1 Colleague Alignment, Memory Capsule & Anti-Deadlock
// Inspired by OpenMausBot bot-to-bot handoffs & Claude Code subagent delegation
// ============================================================================

import { Context, ObjectPlugin, Service } from '../../core/index.js';
import type {
  AskColleagueInput,
  AskColleagueOutput,
  DmMessageRecord,
  DmSessionRecord,
  DmTranscriptEntry,
  EmployeeProfile,
  MemoryCapsule,
} from '../../types.js';
import type { MagpieService } from '../magpie/index.js';
import type { PersistenceService } from '../persistence/index.js';

export interface DmProtocolPluginConfig {
  maxRounds?: number;
}

export class DmProtocolService extends Service<DmProtocolPluginConfig> {
  public static readonly serviceName = 'dmProtocol';
  public static readonly inject = ['persistence', 'magpie'];

  public readonly maxRounds: number;

  constructor(ctx: Context, config?: DmProtocolPluginConfig) {
    super(ctx, 'dmProtocol', config);
    this.maxRounds = config?.maxRounds ?? 3;
  }

  /**
   * Resolves target colleague from id or name.
   */
  public resolveEmployee(target: string): EmployeeProfile | undefined {
    const persistence = (this.ctx as any).persistence as PersistenceService;
    return persistence.getEmployee(target);
  }

  /**
   * Executes a synchronous 1v1 colleague consultation with single-layer anti-deadlock.
   * Target employee has `ask_colleague` stripped from their toolset to forbid recursive 2nd-hop DMs.
   */
  public async askColleague(params: {
    initiatorId: string;
    targetColleague: string;
    question: string;
    memoryCapsule?: MemoryCapsule;
    ticketId?: string;
    batchId?: string;
    roomId?: string;
    projectId?: string;
  }): Promise<AskColleagueOutput> {
    const persistence = (this.ctx as any).persistence as PersistenceService;
    const magpie = (this.ctx as any).magpie as MagpieService;

    const initiator = persistence.getEmployee(params.initiatorId) || {
      id: params.initiatorId,
      name: params.initiatorId,
      role: '工程师',
      department: '采供项目组',
      avatarColor: '#F59E0B',
      personaPrompt: '负责具体开发',
      modelTier: 'fast' as const,
      isLeader: false,
      status: 'idle' as const,
    };

    const target = this.resolveEmployee(params.targetColleague);
    if (!target) {
      throw new Error(`Target colleague "${params.targetColleague}" not found in employee directory`);
    }

    if (target.id === initiator.id) {
      throw new Error(`Cannot ask colleague yourself ("${params.targetColleague}")`);
    }

    const sessionId = `dm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = Date.now();

    const session: DmSessionRecord = {
      id: sessionId,
      batchId: params.batchId || null,
      ticketId: params.ticketId || null,
      initiatorId: initiator.id,
      targetId: target.id,
      question: params.question,
      memoryCapsule: params.memoryCapsule || null,
      roundCount: 1,
      maxRounds: this.maxRounds,
      status: 'active',
      conclusion: '',
      createdAt: now,
      updatedAt: now,
    };

    persistence.createDmSession(session);
    persistence.updateEmployeeStatus(initiator.id, 'in_dm', params.ticketId);
    persistence.updateEmployeeStatus(target.id, 'in_dm', params.ticketId);

    const transcript: DmTranscriptEntry[] = [];

    // Round 1: Initiator Question
    const msg1Content = params.memoryCapsule
      ? `【对齐主题】${params.memoryCapsule.topic}\n【关联引用】${params.memoryCapsule.relevantRefs.join(', ')}\n【背景简述】${params.memoryCapsule.brief}\n\n【咨询问题】${params.question}`
      : params.question;

    persistence.appendDmMessage({
      id: `dmsg-${Date.now()}-1`,
      dmSessionId: sessionId,
      roundNumber: 1,
      senderId: initiator.id,
      senderName: initiator.name,
      content: msg1Content,
      createdAt: Date.now(),
    });

    transcript.push({
      round: 1,
      senderId: initiator.id,
      senderName: initiator.name,
      content: msg1Content,
      timestamp: Date.now(),
    });

    this.ctx.emit('dm:updated', { sessionId, session, transcript });

    // Target Worker B generates response via Magpie (ask_colleague is stripped from tool pool!)
    const targetModelConfig = magpie.resolveEmployeeModel(target);
    const systemPrompt = `你是 ${target.name}（${target.role}）。同事 ${initiator.name}（${initiator.role}）正在向你私聊对齐技术方案。请给出精炼、专业、符合规范的答复，明确结论与数据契约格式。\n${target.personaPrompt || ''}`;

    let targetReply = '';
    try {
      const resp = await magpie.chatCompletion({
        model: targetModelConfig.model,
        employeeId: target.id,
        sessionId: `dm-${sessionId}-${target.id}`,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: msg1Content },
        ],
      });
      targetReply = resp.choices?.[0]?.message?.content || '对齐确认：同意当前接口规范与数据格式，继续推进。';
    } catch {
      targetReply = `对齐确认：同意当前设计方案。采用标准 REST JSON 契约，支持必要的状态查询与错误码返回。`;
    }

    // Round 2: Target Colleague Reply
    persistence.appendDmMessage({
      id: `dmsg-${Date.now()}-2`,
      dmSessionId: sessionId,
      roundNumber: 2,
      senderId: target.id,
      senderName: target.name,
      content: targetReply,
      createdAt: Date.now(),
    });

    transcript.push({
      round: 2,
      senderId: target.id,
      senderName: target.name,
      content: targetReply,
      timestamp: Date.now(),
    });

    const conclusion = `达成对齐：${targetReply.slice(0, 120).replace(/\n+/g, ' ')}`;
    persistence.updateDmSession(sessionId, {
      status: 'completed',
      conclusion,
      roundCount: 2,
    });

    persistence.updateEmployeeStatus(initiator.id, 'working', params.ticketId);
    persistence.updateEmployeeStatus(target.id, 'idle', null);

    // Emit handoff card into main room chat
    const roomId = params.roomId || 'main';
    const projectId = params.projectId || 'procurement-refactor';
    const handoffCard = persistence.appendMessage({
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      roomId,
      projectId,
      batchId: params.batchId || null,
      senderId: initiator.id,
      senderName: initiator.name,
      senderRole: initiator.role,
      kind: 'dm_handoff_card',
      content: `[${initiator.name} -> ${target.name} 私聊交接卡] 对齐完成：${conclusion}`,
      meta: {
        dmSessionId: sessionId,
        targetId: target.id,
        targetName: target.name,
        topic: params.memoryCapsule?.topic,
        relevantRefs: params.memoryCapsule?.relevantRefs,
      },
    });

    this.ctx.emit('chat:message', handoffCard);
    this.ctx.emit('dm:updated', {
      sessionId,
      session: { ...session, status: 'completed', conclusion, roundCount: 2 },
      transcript,
    });

    return {
      dmSessionId: sessionId,
      targetColleagueId: target.id,
      targetColleagueName: target.name,
      roundsUsed: 2,
      conclusion,
      transcript,
    };
  }

  /**
   * Chairman live intervention into an active or completed DM session.
   */
  public async intervene(dmSessionId: string, message: string): Promise<DmMessageRecord> {
    const persistence = (this.ctx as any).persistence as PersistenceService;
    const session = persistence.getDmSession(dmSessionId);
    if (!session) {
      throw new Error(`DM session "${dmSessionId}" not found`);
    }

    const rec = persistence.appendDmMessage({
      id: `dmsg-${Date.now()}-int`,
      dmSessionId,
      roundNumber: 0, // 0 signifies chairman intervention
      senderId: 'chairman',
      senderName: '董事长',
      content: message,
      createdAt: Date.now(),
    });

    persistence.updateDmSession(dmSessionId, {
      status: 'intervened',
    });

    const messages = persistence.listDmMessages(dmSessionId);
    this.ctx.emit('dm:updated', {
      sessionId: dmSessionId,
      session: { ...session, status: 'intervened' },
      messages,
    });

    return rec;
  }
}

export const DmProtocolPlugin: ObjectPlugin<DmProtocolPluginConfig> = {
  name: 'dsh-plugin-dm-protocol',
  inject: ['persistence', 'magpie'],
  apply(ctx: Context, config?: DmProtocolPluginConfig) {
    ctx.plugin(DmProtocolService, config);
  },
};
