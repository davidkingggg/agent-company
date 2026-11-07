import React from 'react';
import { BatteryCharging, Zap, HardDrive } from 'lucide-react';
import { useCompanyStore } from '../../stores/companyStore';

export const QuotaPoolMonitor: React.FC = () => {
  const quotas = useCompanyStore((s) => s.quotas);
  const vaultInfo = useCompanyStore((s) => s.vaultInfo);
  const simulateQuotaExhaustion = useCompanyStore((s) => s.simulateQuotaExhaustion);

  return (
    <div
      data-testid="quota-pool-monitor"
      className="p-3.5"
    >
      <div className="mb-2 flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-xs font-bold text-slate-200">
          <BatteryCharging className="h-4 w-4 text-emerald-400" />
          <span>🔋 本地额度池监控</span>
        </h3>
        <span className="font-mono text-[10px] text-slate-400">
          127.0.0.1:18888
        </span>
      </div>

      <ul className="space-y-2 text-xs">
        {quotas.pools.map((pool) => {
          const isActive = quotas.activePool === pool.id;
          return (
            <li
              key={pool.id}
              data-testid={`quota-pool-${pool.id}`}
              className={`rounded-lg border px-2.5 py-2 ${
                isActive
                  ? 'border-emerald-500/40 bg-emerald-950/20'
                  : 'border-slate-800/90 bg-slate-900/60'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-200">
                  • {pool.displayLabel || `${pool.name}: ${pool.remainingPercent}%`}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-mono ${
                    pool.status === 'exhausted'
                      ? 'bg-rose-500/20 text-rose-300'
                      : isActive
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {pool.status === 'exhausted' ? '0% 耗尽' : isActive ? '主力激活' : '备用待命'}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all ${
                    pool.remainingPercent === 0
                      ? 'bg-rose-500'
                      : pool.tier === 'free'
                      ? 'bg-emerald-400'
                      : 'bg-indigo-400'
                  }`}
                  style={{ width: `${pool.remainingPercent}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>

      <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-400">
        <span>自动切流次数: {quotas.fallbackCount}</span>
        <span data-testid="embedding-engine-badge" className="font-mono text-indigo-300">
          向量: {vaultInfo.embeddingEngine === 'local-onnx' ? 'ONNX 离线' : 'Magpie 优先'}
        </span>
      </div>

      <div className="mt-2.5 grid grid-cols-2 gap-1.5">
        <button
          type="button"
          data-testid="simulate-quota-exhaustion-btn"
          onClick={() =>
            simulateQuotaExhaustion({
              poolId: 'pool-free-codebuddy',
              remainingPercent: 0,
            })
          }
          className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-amber-600 hover:text-white transition cursor-pointer"
        >
          <Zap className="h-3 w-3" />
          <span>[模拟免费额度耗尽]</span>
        </button>

        <button
          type="button"
          data-testid="toggle-onnx-embedding-btn"
          onClick={() =>
            simulateQuotaExhaustion({
              poolId: 'pool-free-codebuddy',
              remainingPercent:
                quotas.pools.find((p) => p.id === 'pool-free-codebuddy')?.remainingPercent ?? 82,
              forceOfflineEmbeddings: vaultInfo.embeddingEngine !== 'local-onnx',
            })
          }
          className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-indigo-600 hover:text-white transition cursor-pointer"
        >
          <HardDrive className="h-3 w-3" />
          <span>[切换离线 ONNX]</span>
        </button>
      </div>
    </div>
  );
};
