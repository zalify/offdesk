import { ChromeButton } from '@openartifactsai/editor-kit/react';
import { cn } from '@openartifactsai/ui';
import { Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { createTab } from './actions.ts';
import { useTabsUi } from './state.ts';

export function TabsError(): ReactNode {
  const error = useTabsUi(state => state.error);
  if (!error) return null;
  return <div role="alert" className="px-2 pt-1 text-[12px] leading-4 text-danger">{error}</div>;
}

export function NewTabButton({ compact = false }: { compact?: boolean }): ReactNode {
  const busy = useTabsUi(state => state.busy);
  return (
    <ChromeButton
      className={cn('relative w-full justify-start text-chrome-muted hover:text-chrome-fg', compact ? 'pl-[26px]' : 'h-8 pl-[29px]')}
      aria-disabled={busy || undefined}
      onClick={() => void createTab()}
    >
      {!compact && <Plus className="absolute left-[7px] size-4" strokeWidth={1.75} />}
      New tab…
    </ChromeButton>
  );
}
