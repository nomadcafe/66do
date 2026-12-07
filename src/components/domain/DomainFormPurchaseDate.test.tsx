/**
 * 购买日期不是必填：注册商 CSV 导入的域名没有它，以前打开这种域名改个标签
 * 都保存不了。
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/react';
import { I18nProvider } from '../../contexts/I18nProvider';
import DomainForm from './DomainForm';
import type { DomainWithTags } from '../../types/dashboard';

const imported = {
  id: 'd1', domain_name: 'imported.com', registrar: 'GoDaddy', purchase_date: null,
  registration_date: '2019-04-01', purchase_cost: 0, renewal_cost: 12, renewal_cycle: 1,
  renewal_count: 0, status: 'active', estimated_value: 0, tags: [], expiry_date: '2027-04-01',
} as unknown as DomainWithTags;

describe('DomainForm 购买日期', () => {
  it('没有购买日期的导入域名可以直接保存', async () => {
    const onSave = vi.fn();
    render(
      <I18nProvider>
        <DomainForm domain={imported} isOpen onClose={vi.fn()} onSave={onSave} />
      </I18nProvider>
    );
    const form = document.getElementById('domain-form-purchase_cost')!.closest('form')!;
    expect(form.querySelector('input[required][aria-label*="YYYY"]')).toBeNull();
    fireEvent.submit(form);
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0].purchase_date).toBeNull();
  });
});
