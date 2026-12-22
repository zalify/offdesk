import * as React from 'react';

/** Keeps the caret in a field at the top of an open menu: when focus goes back from the menu to the row or button that opened it, it comes back to the field. */
export function useMenuSearchInputFocus(field: React.RefObject<HTMLInputElement | null>): void {
  React.useEffect(() => {
    let menu = field.current?.closest('[role="menu"]') ?? null;
    if (menu === null || menu.id === '') return;
    let trigger = menu.ownerDocument.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(menu.id)}"]`);
    if (trigger === null) return;
    let backToField = (event: FocusEvent) => {
      let input = field.current,
        from = event.relatedTarget;
      if (
        input !== null &&
        from instanceof Element &&
        trigger.getAttribute('aria-expanded') === 'true' &&
        input.closest('[role="menu"]')?.contains(from) === true
      )
        input.focus({
          preventScroll: true,
        });
    };
    trigger.addEventListener('focus', backToField);
    return () => trigger.removeEventListener('focus', backToField);
  }, [field]);
}
