import { Users, X } from 'lucide-react';
import { useEffect } from 'react';
import { Menu, MenuItem, MenuLabel, cn } from '@openartifactsai/ui';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { usePageRuntime } from '../page/runtime.ts';
import { useShellDraws } from '../services/shell.ts';
import { enterRoom, useRoom } from './room.ts';
import { prompt } from './visitors.ts';

export function PeopleMenu() {
  const framed = useShellDraws(state => state.draws.has('peers'));
  const { tabs, self, canLead, tour, follow, lead } = useRoom();
  if (framed || (!tabs.length && !tour.leading)) return null;
  const label = tour.guide ? uiFormat`Following ${tour.guide.name}` : uiText('Here now');
  return (
    <Menu align="end" trigger={
      <button
        type="button"
        data-tour="people"
        title={label}
        aria-label={label}
        className={cn('grid size-8 place-items-center rounded-control hover:bg-hover data-[popup-open]:bg-hover',
          (tour.guide || !!tour.leading) && 'text-accent')}
      >
        <Users aria-hidden className="size-4" />
      </button>
    }>
      <MenuLabel>{uiText('Here now')}</MenuLabel>
      {canLead ? (
        <MenuItem data={{ 'data-tour': 'invite' }} onSelect={() => lead(!tour.leading)}>
          {tour.leading ? uiText('Turn off Follow me') : uiText('Follow me')}
        </MenuItem>
      ) : null}
      {tabs.map(tab => {
        const on = tour.guide?.id === tab.id;
        return (
          <MenuItem key={tab.id} data={{ 'data-tour': 'choose' }} onSelect={() => follow(on ? null : tab.id)}>
            <span className="flex min-w-48 items-center gap-2">
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tab.color }} />
              <span className="min-w-0 flex-1 truncate">{tab.name}
                {tab.follows === self ? <span className="block text-xs text-fg-muted">{uiText('Following you')}</span> : null}
              </span>
              <span className="shrink-0 text-xs font-medium">{on ? uiText('Stop') : uiText('Follow')}</span>
            </span>
          </MenuItem>
        );
      })}
    </Menu>
  );
}

function countText(count: number): string {
  if (count === 0) return uiText('You asked everyone to follow');
  return count === 1 ? uiText('1 person is following you') : uiFormat`${count} people are following you`;
}

export function TourNotice({ canLead }: { canLead: boolean }) {
  const page = usePageRuntime(state => state.page);
  useEffect(() => page ? enterRoom(page.root, canLead) : undefined, [page, canLead]);
  const { tour, follow, lead, count, dismiss } = useRoom();
  const request = prompt(tour);
  if (!tour.leading && !request && !tour.guide) return null;
  const title = request ? uiText('Asked to follow') : tour.guide ? uiFormat`Following ${tour.guide.name}` : uiText('Follow me is on');
  return (
    <div
      className="pointer-events-none absolute inset-0 z-20 flex items-start justify-center px-2 pt-2"
      data-tour="frame"
      style={request ? undefined : { boxShadow: 'inset 0 0 0 2px var(--color-accent)' }}
    >
      {tour.guide ? null : (
        <div
          data-tour="notice" role="group" aria-label={title}
          className="pointer-events-auto flex min-w-0 max-w-full items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs shadow-md"
        >
          <span className="size-2 shrink-0 rounded-full bg-accent" aria-hidden />
          <span className="min-w-0 break-words" aria-live="polite">{request ? uiFormat`${request.name} asked everyone to follow` : countText(count)}</span>
          {request ? (
            <>
              <button type="button" className="shrink-0 font-medium underline" onClick={() => follow(request.id)}
                aria-label={uiFormat`See what ${request.name} sees`}>{uiText('Follow')}</button>
              <button type="button" className="grid size-6 shrink-0 place-items-center rounded-control hover:bg-hover" aria-label={uiText('Close')} onClick={dismiss}>
                <X className="size-3.5" aria-hidden />
              </button>
            </>
          ) : (
            <button type="button" className="shrink-0 font-medium underline" aria-label={uiText('Turn off Follow me')} onClick={() => lead(false)}>{uiText('Stop')}</button>
          )}
        </div>
      )}
    </div>
  );
}
