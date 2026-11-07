import React, { useState, useEffect } from 'react';
import { X, UserPlus, AlertCircle } from 'lucide-react';
import { useCompanyStore } from '../../stores/companyStore';
import type { ModelTier } from '../../types';

export const EmployeeOnboardingModal: React.FC = () => {
  const isOnboardingModalOpen = useCompanyStore((s) => s.isOnboardingModalOpen);
  const editingEmployee = useCompanyStore((s) => s.editingEmployee);
  const closeOnboardingModal = useCompanyStore((s) => s.closeOnboardingModal);
  const saveEmployee = useCompanyStore((s) => s.saveEmployee);
  const errorBanner = useCompanyStore((s) => s.errorBanner);

  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [department, setDepartment] = useState('研发一部');
  const [modelTier, setModelTier] = useState<ModelTier>('reasoning');
  const [personaPrompt, setPersonaPrompt] = useState('');
  const [avatarColor, setAvatarColor] = useState('#6366F1');
  const [isLeader, setIsLeader] = useState(false);

  useEffect(() => {
    if (editingEmployee) {
      setId(editingEmployee.id);
      setName(editingEmployee.name);
      setRole(editingEmployee.role);
      setDepartment(editingEmployee.department);
      setModelTier(editingEmployee.modelTier);
      setPersonaPrompt(editingEmployee.personaPrompt);
      setAvatarColor(editingEmployee.avatarColor);
      setIsLeader(editingEmployee.isLeader);
    } else {
      setId('');
      setName('');
      setRole('');
      setDepartment('研发一部');
      setModelTier('reasoning');
      setPersonaPrompt('');
      setAvatarColor('#6366F1');
      setIsLeader(false);
    }
  }, [editingEmployee, isOnboardingModalOpen]);

  if (!isOnboardingModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveEmployee(
      {
        id,
        name,
        role,
        department,
        modelTier,
        personaPrompt,
        avatarColor,
        isLeader,
      },
      Boolean(editingEmployee)
    );
  };

  return (
    <div
      data-testid="employee-onboarding-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-100">
            <UserPlus className="h-4 w-4 text-indigo-400" />
            <span>{editingEmployee ? `编辑员工配置 (${editingEmployee.name})` : '入职新数字员工 (Employee Onboarding)'}</span>
          </div>
          <button
            type="button"
            data-testid="close-onboarding-modal-btn"
            onClick={closeOnboardingModal}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {errorBanner && (
          <div
            data-testid="onboarding-error-msg"
            className="mt-3 flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
          >
            <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
            <span>{errorBanner}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-300 mb-1" htmlFor="emp-id-input">
                员工工号 (ID)
              </label>
              <input
                id="emp-id-input"
                data-testid="emp-id-input"
                type="text"
                value={id}
                disabled={Boolean(editingEmployee)}
                onChange={(e) => setId(e.target.value)}
                placeholder="例如: emp-security-01"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 disabled:opacity-60"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-300 mb-1" htmlFor="emp-name-input">
                员工姓名
              </label>
              <input
                id="emp-name-input"
                data-testid="emp-name-input"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如: 孙安全"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-300 mb-1" htmlFor="emp-role-input">
                岗位角色
              </label>
              <input
                id="emp-role-input"
                data-testid="emp-role-input"
                type="text"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="例如: 安全审计工程师"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-300 mb-1" htmlFor="emp-dept-input">
                所属部门
              </label>
              <input
                id="emp-dept-input"
                data-testid="emp-dept-input"
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="研发一部"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-300 mb-1" htmlFor="emp-tier-select">
              Magpie 模型路由档位 (Model Tier)
            </label>
            <select
              id="emp-tier-select"
              data-testid="emp-tier-select"
              value={modelTier}
              onChange={(e) => setModelTier(e.target.value as ModelTier)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            >
              <option value="reasoning">reasoning (深度推理档: DeepSeek R1 / Claude 3.7)</option>
              <option value="creative">creative (架构与UI创意档: Claude 3.7 / Kimi K2)</option>
              <option value="fast">fast (高速执行与单测档: DeepSeek V3 / CodeBuddy)</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-300 mb-1" htmlFor="emp-persona-input">
              人设提示词与职责规范 (Persona Prompt)
            </label>
            <textarea
              id="emp-persona-input"
              data-testid="emp-persona-input"
              rows={3}
              value={personaPrompt}
              onChange={(e) => setPersonaPrompt(e.target.value)}
              placeholder="输入该员工的专业领域、工具调用偏好及代码质量标准..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={closeOnboardingModal}
              className="rounded-lg bg-slate-800 px-4 py-2 font-medium text-slate-300 hover:bg-slate-700 cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="submit-onboarding-btn"
              className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-500 cursor-pointer"
            >
              {editingEmployee ? '保存更改' : '确认入职并创建记忆库'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
