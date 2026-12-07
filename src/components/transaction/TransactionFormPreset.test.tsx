/**
 * 从域名直接打开交易表单（例如把状态改成「已售」时去记那笔出售）：
 * 域名和类型要预填好，不能让用户再搜一遍域名、再把类型从 buy 改成 sell。
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '../../contexts/I18nProvider';
import TransactionForm from './TransactionForm';
import type { DomainWithTags } from '../../types/dashboard';

const domain = {
  id: 'd1',
  domain_name: 'example.com',
  status: 'active',
  purchase_date: '2024-01-01',
  purchase_cost: 10,
  renewal_cost: 10,
  renewal_cycle: 1,
  tags: [],
} as unknown as DomainWithTags;

describe('TransactionForm preset', () => {
  it('预填域名和类型', () => {
    render(
      <I18nProvider>
        <TransactionForm
          domains={[domain]}
          isOpen
          onClose={vi.fn()}
          onSave={vi.fn()}
          preset={{ domain_id: 'd1', type: 'sell' }}
        />
      </I18nProvider>
    );
    expect((document.getElementById('transaction-form-type') as HTMLSelectElement).value).toBe('sell');
    expect(screen.getAllByText(/example\.com/).length).toBeGreaterThan(0);
  });
});
