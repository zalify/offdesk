import { createContext, useContext, useId, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { Tooltip, cn } from '@openartifactsai/ui';
import type { Dataset, Parameters, QueryRule, QuerySource } from '@openartifactsai/data-core';
import { getSharedSourceCall, sharedCallKey, useSharedAccess } from '../data/shared-access.ts';
import { uiText } from '../i18n/locale.ts';
import { useDocument } from '../state/document.ts';
import { useShown } from '../state/shown.ts';
import { ExpandableDescription } from './code.tsx';
import { SET_BY_THE_PAGE_LABEL, formatParameterValue, plural } from './words.ts';

/** Approval is per template and rule set. A second call on the same connector can still be private. */
export function useSharedQuery(dataset: Dataset): boolean {
  const key = useMemo(() => {
    const call = getSharedSourceCall(dataset);
    return call && { connector: call.connector, id: sharedCallKey(call) };
  }, [dataset]);
  const live = useShown(({ shown }) => shown.mode === 'live');
  const active = useDocument(({ content }) => key !== null && !!content.shared?.[key.connector]);
  const held = useSharedAccess(({ shares }) => key !== null && shares?.get(key.connector)?.keys.has(key.id) === true);
  return live && active && held;
}

export function FilterCount({ count }: { count: number }): ReactElement | null {
  return count === 0 ? null : (
    <span className="ms-2 inline-flex items-center gap-1 text-xs font-normal text-fg-muted">
      <SlidersHorizontal className="size-3.5" aria-hidden />
      {plural(count, 'parameter', 'parameters')}
    </span>
  );
}

interface Highlight {
  name: string | null;
  select: (name: string | null, reveal?: boolean) => void;
}
const FilterContext = createContext<Highlight | null>(null);

/** A list row can reveal a reference below the fold without scrolling the panel or expanding a long query. */
export function FilterScope({ children }: { children: ReactNode }): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<string | null>(null);
  const highlight: Highlight = {
    name: active,
    select(name, reveal) {
      setActive(name);
      if (!reveal) return;
      host.current?.querySelectorAll<HTMLElement>('pre[data-clipped]').forEach((box) => {
        const match = [...box.querySelectorAll<HTMLElement>('[data-filter-ref]')].find((node) => node.dataset.filterRef === name);
        box.scrollTop = match ? box.scrollTop + match.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientHeight - match.offsetHeight) / 2 : 0;
      });
    },
  };
  return (
    <FilterContext.Provider value={highlight}>
      <div className="contents" ref={host}>{children}</div>
    </FilterContext.Provider>
  );
}

function tracking(active: Highlight | null, name: string, reveal = false) {
  if (!active) return {};
  const enter = (): void => active.select(name, reveal);
  const leave = (): void => active.select(null, reveal);
  return {
    'data-active': active.name === name ? '' : undefined,
    onMouseEnter: enter, onMouseLeave: leave, onFocus: enter, onBlur: leave,
  };
}

function currentValue(params: Parameters, name: string): string {
  return formatParameterValue(Object.hasOwn(params, name) ? params[name] : undefined);
}

export function FilterReference({ name, params }: { name: string; params: Parameters }): ReactElement {
  const active = useContext(FilterContext);
  return (
    <Tooltip label={<span className="flex flex-col"><span className="font-mono">{currentValue(params, name)}</span><span className="opacity-70">{SET_BY_THE_PAGE_LABEL}</span></span>}>
      <span
        data-filter-ref={name}
        {...tracking(active, name)}
        tabIndex={0}
        className={cn(
          'rounded bg-accent/15 px-0.5 text-accent underline decoration-dotted underline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-accent',
          active?.name === name && 'bg-accent text-accent-fg',
          active?.name != null && active.name !== name && 'opacity-50',
        )}
      >
        {name}
      </span>
    </Tooltip>
  );
}

function ruleDetails(rule: QueryRule): string {
  return Object.entries(rule)
    .map(([field, value]) => `${field} ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(' \u00b7 ');
}

interface QueryFiltersProps {
  call: QuerySource;
  params: Parameters;
  names: readonly string[];
  shared: boolean;
  editable?: boolean;
}

export function QueryFilters({ names, call, params, shared, editable }: QueryFiltersProps): ReactElement | null {
  const [expanded, expand] = useState(false);
  const active = useContext(FilterContext);
  const list = useId();
  if (!names.length) return null;
  const canExpand = editable && call.rules !== undefined;
  return (
    <div className="flex flex-col gap-1.5">
      {shared && <p className="flex items-start gap-1.5 text-xs text-warning"><SlidersHorizontal className="size-3.5 shrink-0" aria-hidden />{uiText('Viewers can change these values.')}</p>}
      <ul id={list} role="list" className="m-0 flex list-none flex-col gap-1 p-0">
        {names.map((name) => {
          const rule = call.rules && Object.hasOwn(call.rules, name) ? call.rules[name] : undefined;
          const description = rule?.description ?? rule?.items?.description;
          return (
            <li
              key={name}
              data-filter-name={name}
              tabIndex={active ? 0 : undefined}
              {...tracking(active, name, true)}
              className={cn(
                'grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start gap-x-2 gap-y-1 rounded-md py-1 text-[13px] outline-none [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-accent',
                active?.name != null && active.name !== name && 'opacity-50',
              )}
            >
              <code className={cn('w-fit max-w-full rounded bg-accent/15 px-1 text-xs text-accent', active?.name === name && 'bg-accent text-accent-fg')}>{name}</code>
              <span className="whitespace-pre-wrap">{currentValue(params, name)}</span>
              {canExpand && expanded
                ? rule && <div className="col-span-2 font-mono"><ExpandableDescription text={ruleDetails(rule)} /></div>
                : description && <span className="col-span-2 text-xs text-fg-muted">{description}</span>}
            </li>
          );
        })}
      </ul>
      {canExpand && (
        <button className="self-start text-xs text-accent hover:underline" type="button" aria-controls={list} aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? uiText('Hide rules') : uiText('Show rules')}
        </button>
      )}
    </div>
  );
}
