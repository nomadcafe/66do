'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, Save, Globe, Calendar, DollarSign, Tag, Loader2, Plus } from 'lucide-react';
import { validateDomain, sanitizeDomainData, translateValidationMessages } from '../../lib/validation';
import { localCalendarDateISO } from '../../lib/localCalendarDate';
import { DomainWithTags } from '../../types/dashboard';
import DateInput from '../ui/DateInput';
import NumberInput from '../ui/NumberInput';
import { useModalA11y } from '../../hooks/useModalA11y';
import { useI18nContext } from '../../contexts/I18nProvider';

const COMMON_RENEWAL_CYCLES = [1, 2, 3, 5, 10] as const;
const CUSTOM_CYCLE_SENTINEL = 'custom';

// interface Domain {
//   id: string;
//   domain_name: string;
//   registrar: string;
//   purchase_date: string;
//   purchase_cost: number;
//   renewal_cost: number;
//   renewal_cycle: number; // 续费周期（年数）：1, 2, 3等
//   renewal_count: number; // 已续费次数
//   next_renewal_date?: string;
//   expiry_date?: string; // 改为可选字段
//   status: 'active' | 'for_sale' | 'sold' | 'expired';
//   estimated_value: number;
//   tags: string[] | string;
// }

interface DomainFormProps {
  domain?: DomainWithTags;
  isOpen: boolean;
  onClose: () => void;
  onSave: (domain: Omit<DomainWithTags, 'id'>) => void;
  /** 父组件通过 ref 传入最新关闭函数，避免闭包导致关闭无反应 */
  closeRef?: React.MutableRefObject<(() => void) | null>;
  /** 现有域名列表，用于从用户实际数据中提取 registrar 建议（datalist） */
  existingDomains?: DomainWithTags[];
}

export default function DomainForm({ domain, isOpen, onClose, onSave, closeRef, existingDomains }: DomainFormProps) {
  const { t } = useI18nContext();
  const [formData, setFormData] = useState({
    domain_name: '',
    registrar: '',
    purchase_date: '',
    registration_date: '',
    purchase_cost: 0,
    renewal_cost: 0,
    renewal_cycle: 1, // 默认1年续费
    renewal_count: 0, // 默认未续费
    baseline_renewal_as_of: '',
    next_renewal_date: '',
    expiry_date: '',
    status: 'active' as 'active' | 'for_sale' | 'sold' | 'expired',
    estimated_value: 0,
    tags: [] as string[]
  });

  const [tagInput, setTagInput] = useState('');
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [localOpen, setLocalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [useCustomCycle, setUseCustomCycle] = useState(false);
  // 估值是可选项，大部分人不填：默认收起，只留一个「+ 填写预估价值」入口。
  // 已经有值（手填或 GoDaddy 导入）时直接展开，不能把已有数据藏起来。
  const [showEstimatedValue, setShowEstimatedValue] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const registrarSuggestions = useMemo(() => {
    if (!existingDomains?.length) return [] as string[];
    const seen = new Set<string>();
    for (const d of existingDomains) {
      const r = (d.registrar || '').trim();
      if (r) seen.add(r);
    }
    return Array.from(seen).sort((a, b) => a.localeCompare(b));
  }, [existingDomains]);

  useEffect(() => {
    setLocalOpen(isOpen);
  }, [isOpen]);

  // 仅在打开弹窗或切换编辑的域名时用 domain 初始化表单，避免父组件重渲染导致表单被覆盖
  const domainId = domain?.id ?? 'new';
  useEffect(() => {
    if (!isOpen) return;
    setSubmitError(null);
    if (domain) {
      // tags 从 jsonb 列加载是数组；DomainWithTags 类型也保证为数组。string
      // 分支留作"老 JSON 备份恢复"路径的最后兜底——如果哪天有人上传一份
      // 跨版本的备份文件，里面 tags 是 JSON 字符串形态，也别炸。
      const tagsArray = Array.isArray(domain.tags)
        ? domain.tags
        : typeof domain.tags === 'string'
          ? (() => { try { const p = JSON.parse(domain.tags as string); return Array.isArray(p) ? p : []; } catch { return []; } })()
          : [];
      setFormData({
        domain_name: domain.domain_name,
        registrar: domain.registrar || '',
        purchase_date: domain.purchase_date || '',
        registration_date: domain.registration_date || '',
        purchase_cost: domain.purchase_cost || 0,
        renewal_cost: domain.renewal_cost || 0,
        renewal_cycle: domain.renewal_cycle,
        renewal_count: domain.renewal_count,
        baseline_renewal_as_of:
          domain.baseline_renewal_as_of != null
            ? String(domain.baseline_renewal_as_of).slice(0, 10)
            : '',
        next_renewal_date: domain.next_renewal_date || '',
        expiry_date: domain.expiry_date || '',
        status: domain.status as 'active' | 'for_sale' | 'sold' | 'expired',
        estimated_value: domain.estimated_value || 0,
        tags: tagsArray
      });
      setUseCustomCycle(!COMMON_RENEWAL_CYCLES.includes(domain.renewal_cycle as 1 | 2 | 3 | 5 | 10));
      setShowEstimatedValue((domain.estimated_value || 0) > 0);
    } else {
      setFormData({
        domain_name: '',
        registrar: '',
        purchase_date: '',
        registration_date: '',
        purchase_cost: 0,
        renewal_cost: 0,
        renewal_cycle: 1,
        renewal_count: 0,
        baseline_renewal_as_of: localCalendarDateISO(),
        next_renewal_date: '',
        expiry_date: '',
        status: 'active' as 'active' | 'for_sale' | 'sold' | 'expired',
        estimated_value: 0,
        tags: []
      });
      setUseCustomCycle(false);
      setShowEstimatedValue(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅在被编辑域名 id 或弹窗开关变化时同步，不随 domain 引用变化重置
  }, [isOpen, domainId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    const sanitizedData = sanitizeDomainData(formData);
    const validation = validateDomain(sanitizedData);
    
    if (!validation.valid) {
      setValidationErrors(validation.errors);
      if (validation.errors.some((e) => e.includes('estimatedValue'))) setShowEstimatedValue(true);
      return;
    }
    
    setValidationErrors([]);
    setSubmitError(null);
    setIsSubmitting(true);
    try {
      await Promise.resolve(onSave(sanitizedData as Omit<DomainWithTags, 'id'>));
      setLocalOpen(false);
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Save failed. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddTag = () => {
    const tag = tagInput.trim();
    if (tag) {
      setFormData((prev) =>
        prev.tags.includes(tag) ? prev : { ...prev, tags: [...prev.tags, tag] }
      );
      setTagInput('');
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setFormData((prev) => ({
      ...prev,
      tags: prev.tags.filter((tag) => tag !== tagToRemove)
    }));
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddTag();
    }
  };

  const handleClose = () => {
    setLocalOpen(false);
    closeRef?.current?.();
    onClose();
  };

  useEffect(() => {
    if (!localOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        handleClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handleClose 由组件内部引用稳定，依赖 localOpen 已足够
  }, [localOpen]);

  useModalA11y(panelRef, localOpen);

  if (!localOpen) return null;

  const modalContent = (
    <div
      className="fixed inset-0 flex justify-end"
      style={{ zIndex: 99999 }}
      role="dialog"
      aria-modal="true"
      aria-label={domain ? t('dashboard.domainFormTitleEdit') : t('dashboard.domainFormTitleAdd')}
    >
      <div
        data-close-domain-form
        className="absolute inset-0 bg-black/40 cursor-pointer"
        aria-hidden
        onClick={handleClose}
      />
      <div
        ref={panelRef}
        className="relative bg-white w-full max-w-xl h-full overflow-y-auto shadow-xl flex flex-col focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 bg-white border-b px-6 py-4 flex items-center justify-between z-10 shrink-0">
          <h2 className="text-xl font-semibold text-stone-900">
            {domain ? t('dashboard.domainFormTitleEdit') : t('dashboard.domainFormTitleAdd')}
          </h2>
          <button
            type="button"
            data-close-domain-form
            onClick={handleClose}
            className="text-stone-400 hover:text-stone-600 p-1 rounded hover:bg-stone-100 cursor-pointer"
            aria-label={t('common.close')}
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        <form
          id="domain-form"
          onSubmit={handleSubmit}
          className="p-6 space-y-6"
          aria-describedby={validationErrors.length > 0 ? 'domain-form-errors' : undefined}
        >
          {/* 提交/保存错误 */}
          {submitError && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-red-800 text-sm" role="alert">
              {submitError}
            </div>
          )}
          {/* 验证错误显示 */}
          {validationErrors.length > 0 && (
            <div id="domain-form-errors" className="bg-red-50 border border-red-200 rounded-lg p-4" role="alert">
              <h3 className="text-red-800 font-medium mb-2">{t('common.formErrorsHeading')}</h3>
              <ul className="text-red-700 text-sm space-y-1">
                {translateValidationMessages(validationErrors, t).map((error, index) => (
                  <li key={index}>• {error}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label htmlFor="domain-form-domain_name" className="block text-sm font-medium text-stone-700 mb-2">
                <Globe className="h-4 w-4 inline mr-1" />
                {t('dashboard.domainNameLabel')} *
              </label>
              <input
                id="domain-form-domain_name"
                type="text"
                required
                value={formData.domain_name}
                onChange={(e) => setFormData((prev) => ({ ...prev, domain_name: e.target.value }))}
                className="w-full px-3 py-2 border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder={t('dashboard.domainNamePlaceholder')}
                // 按 i18n 键判断而不是按译文文本——之前 includes('domain') 只在英文
                // 文案下偶然成立，中文报错时 aria-invalid 永远是 false
                aria-invalid={validationErrors.some((e) => e.startsWith('validation.domain.name'))}
              />
            </div>

            <div>
              <label htmlFor="domain-form-registrar" className="block text-sm font-medium text-stone-700 mb-2">
                {t('dashboard.registrarLabel')}
              </label>
              <input
                id="domain-form-registrar"
                type="text"
                value={formData.registrar}
                onChange={(e) => setFormData((prev) => ({ ...prev, registrar: e.target.value }))}
                className="w-full px-3 py-2 border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder={t('dashboard.registrarPlaceholder')}
                list={registrarSuggestions.length > 0 ? 'domain-form-registrar-list' : undefined}
                autoComplete="off"
              />
              {registrarSuggestions.length > 0 && (
                <datalist id="domain-form-registrar-list">
                  {registrarSuggestions.map((r) => (
                    <option key={r} value={r} />
                  ))}
                </datalist>
              )}
            </div>

            <DateInput
              label={t('dashboard.purchaseDateLabel')}
              icon={<Calendar className="h-4 w-4" />}
              value={formData.purchase_date}
              onChange={(value) => setFormData((prev) => ({ ...prev, purchase_date: value }))}
              // 不再必填：注册商 CSV 导入的域名没有购买日期（CSV 里只有注册日），
              // 以前打开这种域名改个标签都存不了，只能现编一个日期。校验和成本
              // 计算都接受空值（无日期的成本视为早已发生）。
              className="w-full"
            />

            <div className="md:col-span-2 space-y-1">
              <DateInput
                label={t('dashboard.expiryDateLabel')}
                icon={<Calendar className="h-4 w-4" />}
                value={formData.expiry_date}
                onChange={(value) => setFormData((prev) => ({ ...prev, expiry_date: value }))}
                className="w-full max-w-md"
              />
              <p className="text-xs text-stone-500">{t('dashboard.expiryDateOptionalHint')}</p>
            </div>

            {/* registration_date 跟 purchase_date 是两件事：前者是域名在
                registrar 端的原始注册日期，后者是 this user 何时获取该域名。
                米市买入的域名两者差几年是常态。CSV 导入时自动从注册商导出
                的 Created/Registration Date 列填这一格；用户也可以手动改。 */}
            <div className="md:col-span-2 space-y-1">
              <DateInput
                label={t('dashboard.registrationDateLabel')}
                icon={<Calendar className="h-4 w-4" />}
                value={formData.registration_date}
                onChange={(value) => setFormData((prev) => ({ ...prev, registration_date: value }))}
                className="w-full max-w-md"
              />
              <p className="text-xs text-stone-500">
                {t('dashboard.registrationDateHelp')}
              </p>
            </div>

            <div>
              <label htmlFor="domain-form-purchase_cost" className="block text-sm font-medium text-stone-700 mb-2">
                <DollarSign className="h-4 w-4 inline mr-1" />
                {t('dashboard.purchaseCostLabel')}
              </label>
              <NumberInput
                id="domain-form-purchase_cost"
                min={0}
                blankWhenZero
                value={formData.purchase_cost}
                onChange={(v) => setFormData((prev) => ({ ...prev, purchase_cost: v ?? 0 }))}
                className="w-full px-3 py-2 border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="0.00"
              />
            </div>

            <div>
              <label htmlFor="domain-form-renewal_cost" className="block text-sm font-medium text-stone-700 mb-2">
                <DollarSign className="h-4 w-4 inline mr-1" />
                {t('dashboard.renewalCostLabel')}
              </label>
              <NumberInput
                id="domain-form-renewal_cost"
                min={0}
                blankWhenZero
                value={formData.renewal_cost}
                onChange={(v) => setFormData((prev) => ({ ...prev, renewal_cost: v ?? 0 }))}
                className="w-full px-3 py-2 border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder="0.00"
              />
            </div>

        <div>
          <label htmlFor="domain-form-renewal_cycle" className="block text-sm font-medium text-stone-700 mb-2">
            <Calendar className="h-4 w-4 inline mr-1" />
            {t('dashboard.renewalCycleYears')}
          </label>
          {useCustomCycle ? (
            <NumberInput
              id="domain-form-renewal_cycle"
              integer
              min={1}
              max={10}
              blankWhenZero
              value={formData.renewal_cycle}
              onChange={(v) => setFormData((prev) => ({ ...prev, renewal_cycle: v ?? 0 }))}
              className="w-full px-3 py-2 border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder={t('dashboard.renewalCycleCustomPlaceholder')}
            />
          ) : (
            <select
              id="domain-form-renewal_cycle"
              value={formData.renewal_cycle}
              onChange={(e) => {
                if (e.target.value === CUSTOM_CYCLE_SENTINEL) {
                  setUseCustomCycle(true);
                  setFormData((prev) =>
                    COMMON_RENEWAL_CYCLES.includes(prev.renewal_cycle as 1 | 2 | 3 | 5 | 10)
                      ? { ...prev, renewal_cycle: 4 }
                      : prev
                  );
                  return;
                }
                setFormData((prev) => ({ ...prev, renewal_cycle: parseInt(e.target.value, 10) || 1 }));
              }}
              className="w-full px-3 py-2 border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value={1}>{t('dashboard.renewalCycle1Year')}</option>
              <option value={2}>{t('dashboard.renewalCycle2Years')}</option>
              <option value={3}>{t('dashboard.renewalCycle3Years')}</option>
              <option value={5}>{t('dashboard.renewalCycle5Years')}</option>
              <option value={10}>{t('dashboard.renewalCycle10Years')}</option>
              <option value={CUSTOM_CYCLE_SENTINEL}>{t('dashboard.renewalCycleCustom')}</option>
            </select>
          )}
          <p className="text-xs text-stone-500 mt-1">
            {t('dashboard.renewalCycleHelp')}
          </p>
        </div>

        <div>
          <label htmlFor="domain-form-renewal_count" className="block text-sm font-medium text-stone-700 mb-2">
            <Calendar className="h-4 w-4 inline mr-1" />
            {t('dashboard.renewalCountLabel')}
          </label>
          <NumberInput
            id="domain-form-renewal_count"
            integer
            min={0}
            blankWhenZero
            value={formData.renewal_count}
            onChange={(v) => setFormData((prev) => ({ ...prev, renewal_count: v ?? 0 }))}
            className="w-full px-3 py-2 border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            placeholder={t('dashboard.renewalCountPlaceholder')}
          />
          <p className="text-xs text-stone-500 mt-1">
            {t('dashboard.renewalCountHelp')}
          </p>
        </div>

            {/* baseline_renewal_as_of: 只在编辑老域名时暴露这个会计切换点。
                Add 模式下没有意义（新域名还没有 renew tx），统一默认 today
                通过 useEffect 写入 formData 即可，不必让用户面对一个看了
                也不知道是什么的 field（label 字面意义 = 创建时间戳，实际
                却是 archive ↔ tx 累加的切换日期，反差容易误导）。 */}
            {domain && (
              <>
                <DateInput
                  label={t('dashboard.baselineRenewalAsOfLabel')}
                  icon={<Calendar className="h-4 w-4" />}
                  value={formData.baseline_renewal_as_of}
                  onChange={(value) =>
                    setFormData((prev) => ({ ...prev, baseline_renewal_as_of: value }))
                  }
                  className="w-full md:col-span-2"
                />
                <p className="text-xs text-stone-500 md:col-span-2 -mt-4">
                  {t('dashboard.baselineRenewalAsOfHelp')}
                </p>
              </>
            )}

            {showEstimatedValue ? (
              <div>
                <label htmlFor="domain-form-estimated_value" className="block text-sm font-medium text-stone-700 mb-2">
                  <DollarSign className="h-4 w-4 inline mr-1" />
                  {t('dashboard.estimatedValueLabel')}
                </label>
                <NumberInput
                  id="domain-form-estimated_value"
                  min={0}
                  blankWhenZero
                  value={formData.estimated_value}
                  onChange={(v) => setFormData((prev) => ({ ...prev, estimated_value: v ?? 0 }))}
                  className="w-full px-3 py-2 border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="0.00"
                />
              </div>
            ) : (
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => setShowEstimatedValue(true)}
                  className="inline-flex items-center gap-1 py-2 text-sm text-stone-500 hover:text-stone-800 cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  {t('dashboard.addEstimatedValue')}
                </button>
              </div>
            )}

            <div>
              <label htmlFor="domain-form-status" className="block text-sm font-medium text-stone-700 mb-2">
                {t('dashboard.statusLabel')}
              </label>
              <select
                id="domain-form-status"
                value={formData.status}
                onChange={(e) => setFormData((prev) => ({ ...prev, status: e.target.value as 'active' | 'for_sale' | 'sold' | 'expired' }))}
                className="w-full px-3 py-2 border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="active">{t('common.active')}</option>
                <option value="for_sale">{t('common.forSale')}</option>
                <option value="sold">{t('common.sold')}</option>
                <option value="expired">{t('common.expired')}</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-stone-700 mb-2">
              <Tag className="h-4 w-4 inline mr-1" />
              {t('dashboard.tagsLabel')}
            </label>
            <div className="flex flex-wrap gap-2 mb-2">
              {formData.tags.map((tag, index) => (
                <span
                  key={index}
                  className="inline-flex items-center px-3 py-1 rounded-full text-sm bg-blue-100 text-blue-800"
                >
                  {tag}
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    className="ml-2 text-blue-600 hover:text-blue-800"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex space-x-2">
              <input
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyPress={handleKeyPress}
                className="flex-1 px-3 py-2 border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                placeholder={t('dashboard.addTagPlaceholder')}
              />
              <button
                type="button"
                onClick={handleAddTag}
                className="px-4 py-2 bg-stone-100 text-stone-700 rounded-md hover:bg-stone-200"
              >
                {t('dashboard.add')}
              </button>
            </div>
          </div>

          <div className="flex justify-end space-x-3 pt-6 border-t">
            <button
              type="button"
              data-close-domain-form
              onClick={handleClose}
              className="px-4 py-2 text-stone-600 hover:text-stone-800 cursor-pointer"
            >
              {t('dashboard.cancel')}
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-70 disabled:cursor-not-allowed flex items-center space-x-2"
            >
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              <span>{isSubmitting ? (domain ? t('dashboard.updating') : t('dashboard.adding')) : (domain ? t('dashboard.updateDomain') : t('dashboard.addDomain'))}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(modalContent, document.body);
}
