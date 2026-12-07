/**
 * 域名表单里的「预估价值」默认收起：大部分人不填，平铺出来只是噪音。
 * 但已有估值（手填或 GoDaddy 导入）的域名打开编辑时必须直接展开——
 * 不能把已经存在的数据藏在一个按钮后面。
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { I18nProvider } from '../../contexts/I18nProvider';
import DomainForm from './DomainForm';
import type { DomainWithTags } from '../../types/dashboard';

const existing = {
  id: 'd1',
  domain_name: 'example.com',
  registrar: 'Namecheap',
  purchase_date: '2025-01-10',
  purchase_cost: 100,
  renewal_cost: 12,
  renewal_cycle: 1,
  renewal_count: 0,
  status: 'active',
  estimated_value: 0,
  tags: [],
} as unknown as DomainWithTags;

const renderForm = (domain?: DomainWithTags) =>
  render(
    <I18nProvider>
      <DomainForm domain={domain} isOpen onClose={vi.fn()} onSave={vi.fn()} />
    </I18nProvider>
  );

const valueInput = () => document.getElementById('domain-form-estimated_value');

describe('DomainForm 预估价值', () => {
  it('新增域名时收起，点按钮后展开', () => {
    renderForm();
    expect(valueInput()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /estimated value|预估价值/i }));
    expect(valueInput()).not.toBeNull();
  });

  it('编辑一个没填估值的域名：同样收起', () => {
    renderForm(existing);
    expect(valueInput()).toBeNull();
  });

  it('编辑已有估值的域名：直接展开并显示原值', () => {
    renderForm({ ...existing, estimated_value: 2500 } as DomainWithTags);
    const input = valueInput() as HTMLInputElement | null;
    expect(input).not.toBeNull();
    expect(input!.value).toContain('2500');
  });
});
