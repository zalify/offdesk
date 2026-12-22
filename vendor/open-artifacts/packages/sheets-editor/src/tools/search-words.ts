/** Words besides a tool's label that find it, by the key the tool is told by. */
type SearchWordsByKey = Partial<Record<string, () => string>>;
export type InsertSearchWordsKey =
  | 'status'
  | 'size'
  | 'priority'
  | 'yesNo'
  | 'approval'
  | 'health'
  | 'dropdownOfSet'
  | 'today'
  | 'tomorrow'
  | 'yesterday';
