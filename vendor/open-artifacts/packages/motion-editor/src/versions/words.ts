import { uiText } from '../i18n/labels.ts';
import type { FilmShapeId } from '@openartifactsai/motion-core';
import { joinWithAnd } from '@openartifactsai/motion-core';

export const ORIGINAL = uiText('Original');
export const versionNumber = (n: number): string => uiText('Version {0}', n);
export const versionAtRatio = (version: string, ratio: string): string => `${version}, ${ratio}`;
export const versionMaking = (version: string): string => uiText('{0}, the agent is making it.', version);
export const versionNotFinished = (version: string): string => uiText('{0}, not finished', version);
export const versionAtRatioMaking = (version: string, ratio: string): string => uiText('{0}, {1}. The agent is making it.', version, ratio);
export const ASK_FINISH = uiText('Ask the agent to finish it');
export const ASK_VARIATIONS = uiText('Ask the agent for variations');
export const variationName = (n: number): string => uiText('Variation {0}', n);
export const variationsOnWay = (count: number): string => count === 1 ? uiText('1 variation on the way') : uiText('{0} variations on the way', count);
export const MOVE_LEFT = uiText('Move left');
export const MOVE_RIGHT = uiText('Move right');
export const MOVE_VERSION = uiText('Move version');
export const moved = (version: string, number: number, total: number): string => uiText('{0} moved to {1} of {2}', version, number, total);
export const MOVES_OFF = uiText('Moving versions is off while the agent is working.');
export const DELETE_WHEN_DONE = uiText('You can delete it once the agent has finished.');
export const FIRST_CHANGED = uiText('The first version has changed since, so this can\u2019t be undone.');
export const BLANK_VERSION = 'Blank version';
export const VERSIONS = uiText('Versions');
export const optionsFor = (version: string): string => uiText('Options for {0}', version);
export const VERSION = uiText('Version');
export const RENAME = uiText('Rename');
export const DUPLICATE = uiText('Duplicate');
export const DELETE = uiText('Delete');
export const deleted = (version: string): string => uiText('{0} deleted', version);
export const isBack = (version: string): string => uiText('{0} is back', version);
export const UNDO = uiText('Undo');
export const copyOf = (version: string): string => `Copy of ${version}`;
export const ASK_THREE = uiText('Ask the agent for three versions');
export const ASK_DIFFERENT = uiText('Ask the agent for a different version\u2026');
export const RENAME_VERSION = uiText('Rename version');
export const NAME = uiText('Name');
export const SAVE = uiText('Save');
export const CANCEL = uiText('Cancel');

export const ASPECT_RATIOS = uiText('Aspect ratios');
export const NEW_VERSION = uiText('New version');
export const ADD_RATIO = uiText('Add an aspect ratio');
export const ON_ITS_WAY = uiText('On its way');
export const ALREADY_ASKED = uiText('Already asked');
export const ratioWaiting = (shape: string): string => uiText('{0}, the agent is laying it out.', shape);
export const CUSTOM_RATIO = uiText('Custom\u2026');
export const customRatioLimit = (most: number): string => uiText('You can have up to {0} custom aspect ratios. Ask the agent to remove one first.', most);
export const CUSTOM_RATIO_TITLE = uiText('Custom aspect ratio');
export const WIDTH = uiText('Width');
export const HEIGHT = uiText('Height');
export const customRatioRange = (most: number): string => uiText('Enter a ratio from 1:{0} to {1}:1.', most, most);
export const alreadyAdded = (ratio: string): string => uiText('{0} is already added.', ratio);
export const ASK_AGENT = uiText('Ask the agent');
export const sizeText = ({ width, height }: { width: number; height: number }): string => `${width} × ${height}`;
export const ONE_AT_A_TIME = uiText('One at a time');
export const SIDE_BY_SIDE = uiText('Side by side');
export const LAYOUT = uiText('Layout');
export const ASK_WHEN_DONE = uiText('You can ask once the agent has finished.');
export const ASK_WAITING = uiText('Your last request is waiting for the agent.');

export function askRatiosLabel(count: number): string {
  if (count === 2) return uiText('Ask the agent for both');
  if (count === 3) return uiText('Ask the agent for all three');
  if (count === 1) return uiText('Ask the agent for it');
  return uiText('Ask the agent for all four');
}

const SHAPE_LABELS: Readonly<Record<FilmShapeId, string>> = {
  wide: uiText('Wide, 16:9'),
  vertical: uiText('Tall, 9:16'),
  square: uiText('Square, 1:1'),
  portrait: uiText('Portrait, 4:5'),
};
const SHAPE_NAMES: Readonly<Record<FilmShapeId, string>> = {
  wide: uiText('Wide'),
  vertical: uiText('Tall'),
  square: uiText('Square'),
  portrait: uiText('Portrait'),
};

/** `Tall, 9:16`; a size that is none of the named shapes goes by its ratio. */
export const shapeLabel = (id: FilmShapeId | null, ratio: string): string => (id === null ? ratio : SHAPE_LABELS[id]);
export const shapeName = (id: FilmShapeId | null, ratio: string): string => (id === null ? ratio : SHAPE_NAMES[id]);

export const showing = (shape: string): string => uiText('Showing {0}', shape);
export const ready = (shapes: readonly string[]): string => shapes.length === 1 ? uiText('{0} is ready', joinWithAnd(shapes)) : uiText('{0} are ready', joinWithAnd(shapes));

export const AT_MOST = uiText('This animation has as many versions as it can hold. Delete one to add another.');
export const TOO_LARGE = uiText('This animation is too large to hold another version. Delete one to make room.');
export const STILL_MAKING = uiText('The agent is still making this version. Duplicate it once its scenes are in.');
export const FIRST_OLDER = uiText('This animation was made in an older way, so its first version can\u2019t be copied. Ask the agent for a new version instead.');
export const OPEN_DELETED = uiText('The version you had open was deleted, so the first version is showing.');
export const NOT_SAVED = uiText('Couldn\u2019t save, so nothing changed. Try again.');
export const CODE_ERROR = uiText('The animation\u2019s code has an error');
export const EXPORTING = uiText('Exporting. Playback returns when it\u2019s done.');
export const EXPORT = uiText('Export');

export const zoomFit = (pct: number): string => uiText('{0}%, fit all', pct);
export const zoomPct = (pct: number): string => `${pct}%`;
export const ZOOM = uiText('Zoom');
export const ZOOM_IN = uiText('Zoom in');
export const ZOOM_OUT = uiText('Zoom out');
