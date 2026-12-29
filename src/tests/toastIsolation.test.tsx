import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ToastProvider } from '../shared/ui/Surfaces';
import { useToast } from '../shared/ui/toastContext';

it('drops previous account notifications and late responses after a session change', () => {
  let late: () => void = () => undefined;
  function Example() {
    const { pushToast } = useToast();
    return <button onClick={() => {
      pushToast({ title: 'Alpha workspace', tone: 'success' });
      late = () => pushToast({ title: 'Alpha report', tone: 'info' });
    }}>Notify</button>;
  }
  const view = (accountId?: string) => <ToastProvider accountId={accountId}><Example /></ToastProvider>;
  const { rerender } = render(view('owner'));
  fireEvent.click(screen.getByText('Notify'));
  expect(screen.getByText('Alpha workspace')).toBeVisible();
  rerender(view());
  expect(screen.queryByText('Alpha workspace')).toBeNull();
  rerender(view('peer'));
  act(() => late());
  expect(screen.queryByText('Alpha report')).toBeNull();
  rerender(view('owner'));
  expect(screen.queryByText(/Alpha/)).toBeNull();
});
