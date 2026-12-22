import { ContextMenu } from '../../kit/context-menu.tsx';
import { translateMessage } from '../../i18n/messages.ts';
import { truncateGraphemes } from '../../i18n/grid-action-labels.ts';
interface FindInSheetItemProps {
  words: string;
  isUnderEnter: boolean;
  hint: string;
  onAsked(): void;
}
