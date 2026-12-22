import { Icon } from '../../kit/icon.tsx';
import { sheetMessages } from '../../i18n/sheet-messages.ts';
export const wrapTextIcon = () =>
  <Icon name="TextWrap" size="sm" />;
export const wrapTextTool = () => ({
  id: 'wrapText',
  icon: wrapTextIcon,
  label: sheetMessages.wrapText(),
  canAct: true,
  whyNot: null,
});
