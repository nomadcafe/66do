/**
 * 平台费输入：只在出售时出现；按百分比填了之后再改交易金额，费用要跟着重算。
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { I18nProvider } from '../../contexts/I18nProvider';
import TransactionForm from './TransactionForm';
import type { DomainWithTags } from '../../types/dashboard';

const domain = {
  id: 'd1', domain_name: 'example.com', status: 'active', purchase_date: '2024-01-01',
  purchase_cost: 10, renewal_cost: 10, renewal_cycle: 1, tags: [],
} as unknown as DomainWithTags;

const byId = (id: string) => document.getElementById(id) as HTMLInputElement | null;

function renderAs(type: 'buy' | 'sell') {
  render(
    <I18nProvider>
      <TransactionForm domains={[domain]} isOpen onClose={vi.fn()} onSave={vi.fn()} preset={{ domain_id: 'd1', type }} />
    </I18nProvider>
  );
}

describe('平台费', () => {
  it('买入时不显示平台费', () => {
    renderAs('buy');
    expect(byId('transaction-form-platform-fee-pct')).toBeNull();
    expect(byId('transaction-form-platform-fee-amount')).toBeNull();
  });

  it('出售时先填百分比、后填金额，费用按百分比算出来', () => {
    renderAs('sell');
    fireEvent.change(byId('transaction-form-platform-fee-pct')!, { target: { value: '10' } });
    fireEvent.change(byId('transaction-form-amount')!, { target: { value: '1000' } });
    expect(byId('transaction-form-platform-fee-amount')!.value).toBe('100');
  });

  it('按金额填的固定费用，改交易金额时不动', () => {
    renderAs('sell');
    fireEvent.change(byId('transaction-form-amount')!, { target: { value: '1000' } });
    fireEvent.change(byId('transaction-form-platform-fee-amount')!, { target: { value: '25' } });
    fireEvent.change(byId('transaction-form-amount')!, { target: { value: '2000' } });
    expect(byId('transaction-form-platform-fee-amount')!.value).toBe('25');
  });
});
