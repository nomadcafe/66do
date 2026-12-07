/**
 * 「恭喜成交」分享弹窗只在新记一笔出售时出现。以前每次保存 type=sell 都弹：
 * 编辑一笔老出售改个备注也会弹出恭喜。
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import { I18nProvider } from '../../contexts/I18nProvider';
import TransactionForm from './TransactionForm';
import type { DomainWithTags, TransactionWithRequiredFields } from '../../types/dashboard';

const domain = {
  id: 'd1', domain_name: 'example.com', status: 'sold', purchase_date: '2024-01-01',
  purchase_cost: 10, renewal_cost: 10, renewal_cycle: 1, tags: [],
} as unknown as DomainWithTags;

const existingSale = {
  id: 't1', domain_id: 'd1', type: 'sell', amount: 500, net_amount: 500, platform_fee: 0,
  currency: 'USD', date: '2026-03-10', payment_plan: 'lump_sum',
} as unknown as TransactionWithRequiredFields;

function renderForm(props: Partial<React.ComponentProps<typeof TransactionForm>>) {
  const onSave = vi.fn();
  const onSaleComplete = vi.fn();
  render(
    <I18nProvider>
      <TransactionForm domains={[domain]} isOpen onClose={vi.fn()} onSave={onSave} onSaleComplete={onSaleComplete} {...props} />
    </I18nProvider>
  );
  return { onSave, onSaleComplete };
}

const submit = () =>
  fireEvent.submit((document.getElementById('transaction-form-amount') as HTMLInputElement).closest('form')!);

describe('onSaleComplete', () => {
  it('编辑已有出售：不弹恭喜', async () => {
    const { onSave, onSaleComplete } = renderForm({ transaction: existingSale });
    submit();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSaleComplete).not.toHaveBeenCalled();
  });

  it('新记一笔出售：弹恭喜', async () => {
    const { onSave, onSaleComplete } = renderForm({ preset: { domain_id: 'd1', type: 'sell' } });
    const amount = document.getElementById('transaction-form-amount') as HTMLInputElement;
    fireEvent.change(amount, { target: { value: '500' } });
    const seg = (s: string) => document.querySelector(`input[aria-label*="(${s})"]`) as HTMLInputElement;
    if (seg('YYYY')) {
      fireEvent.change(seg('YYYY'), { target: { value: '2026' } });
      fireEvent.change(seg('MM'), { target: { value: '03' } });
      fireEvent.change(seg('DD'), { target: { value: '10' } });
    }
    submit();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    await waitFor(() => expect(onSaleComplete).toHaveBeenCalled());
  });
});
