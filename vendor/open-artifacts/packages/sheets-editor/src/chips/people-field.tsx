import { Avatar } from '../kit/avatar.tsx';
import * as React from 'react';
import { FieldOfChips, type ChipInField, type FieldOfChipsProps } from './field-of-chips.tsx';
import { peoplePickerMessages } from '../i18n/chip-labels.ts';
import type { ProfileOfPerson } from './people-list.ts';
import { PERSON_AVATAR_LOOK } from './person-avatar-look.ts';
export interface PeopleFieldProps extends Omit<FieldOfChipsProps, 'mostWidth' | 'chips' | 'hint' | 'onChipRemoved'> {
  people: readonly ProfileOfPerson[] | null;
  chipGoneTo: string | null;
  onPersonRemoved: (userId: string) => void;
}
