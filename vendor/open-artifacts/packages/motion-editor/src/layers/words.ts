import { uiText } from '../i18n/labels.ts';
/** The words of the Layers section, its Appearance, Text styles and Animate groups, and the picture's selection. */

export const LAYERS_TITLE = uiText('Layers');
export const PAUSE_TO_SEE_LAYERS = uiText('Pause to see the layers.');
export const READING_LAYERS = uiText('Reading\u2026');
export const NO_LAYERS = uiText('No layers found here.');
export const COULD_NOT_READ_LAYERS = uiText('Couldn\u2019t read the layers.');
export const COULD_NOT_UPDATE_LAYERS = uiText('Couldn\u2019t update the layers.');
export const TRY_AGAIN = uiText('Try again');
export const LAYER_TREE_LABEL = uiText('Layers at this moment');
export const DESELECT_LAYER = uiText('Deselect the layer');
export const HIDE = uiText('Hide');
export const SHOW = uiText('Show');
export const hideLayer = (name: string): string => uiText('Hide {0}', name);
export const showLayer = (name: string): string => uiText('Show {0}', name);
export const ofSiblings = (name: string, n: number, of: number): string => uiText('{0}, {1} of {2}', name, n, of);
export const itemCount = (count: number): string => (count === 1 ? uiText('1 item') : uiText('{0} items', count));
export const OFF_PICTURE = uiText('not on the picture now');
export const HIDDEN_ROW = uiText('hidden');
export const IN_HIDDEN_LAYER = uiText('in a hidden layer');
export const inHiddenLayer = (name: string): string => uiText('in the hidden layer {0}', name);
export const CONTAINS_PICKED = uiText('contains the selected layer');
export const ESCAPE_DESELECTS = uiText('Press Escape to deselect');
export const layerSelected = (name: string): string => uiText('{0} selected', name);
export const NOTHING_SELECTED = uiText('Nothing selected');

/** What the list calls a layer that has no name of its own. */
export const KIND_LABELS = {
  text: uiText('Text'),
  image: uiText('Image'),
  shape: uiText('Rectangle'),
  group: uiText('Group'),
  ground: uiText('Background'),
} as const;
export const OVAL = uiText('Oval');
export const DRAWN_LABELS = {
  graphic: uiText('Graphic'),
  drawing: uiText('Graphic'),
  group: uiText('Group'),
  line: uiText('Line'),
  path: uiText('Path'),
  polygon: uiText('Polygon'),
} as const;

// Appearance
export const APPEARANCE_TITLE = uiText('Appearance');
export const FILL = uiText('Fill');
export const STROKE = uiText('Stroke');
export const COLOR = uiText('Color');
export const colorN = (n: number): string => uiText('Color {0}', n);
export const SCALE = uiText('Scale');
export const POSITION = uiText('Position');
export const ROTATION = uiText('Rotation');
export const PROPORTIONS = uiText('Proportions');
export const POINTS = uiText('Points');
export const EDIT_POINTS = uiText('Edit points');
export const SHAPE_POINTS = uiText('Points of the selected shape');
export const pointN = (n: number, count: number): string => uiText('Point {0} of {1}', n, count);
export const curveHandleN = (n: number, count: number): string => uiText('Curve handle {0} of {1}', n, count);
export const SHAPE = uiText('Shape');
export const POINT = uiText('Point');
export const POINT_X = 'X';
export const POINT_Y = 'Y';
export const LEFT = uiText('Left');
export const TOP = uiText('Top');
export const WIDTH = uiText('Width');
export const HEIGHT = uiText('Height');

// The frame round the picked layer on the picture
export const FRAME_LABEL = uiText('Selected layer on the picture');
export const FRAME_MOVE = uiText('Move');
export const FRAME_ROTATE = uiText('Rotate');
export const degrees = (figure: number): string => `${figure.toLocaleString()}°`;
export const CORNER_LABELS = {
  nw: uiText('Scale from the top left corner'),
  ne: uiText('Scale from the top right corner'),
  sw: uiText('Scale from the bottom left corner'),
  se: uiText('Scale from the bottom right corner'),
} as const;
export const STRETCH_LABELS = {
  n: uiText('Stretch from the top'),
  e: uiText('Stretch from the right'),
  s: uiText('Stretch from the bottom'),
  w: uiText('Stretch from the left'),
} as const;
export const RADIUS = uiText('Radius');
export const RESET = uiText('Reset');
export const resetWhat = (what: string): string => uiText('Reset {0}', what.toLowerCase());
export const IN_THIS_ANIMATION = uiText('In this animation');
export const MIXED = uiText('Mixed');

// Text styles
export const TEXT_STYLES_TITLE = uiText('Text styles');
export const BOLD = uiText('Bold');
export const ITALIC = uiText('Italic');
export const WEIGHT = uiText('Weight');
export const EMPHASIS = uiText('Emphasis');
export const FONT_SIZE = uiText('Font size');
export const SPACING = uiText('Spacing');
export const LINE_HEIGHT = uiText('Line height');
export const LETTER_SPACING = uiText('Letter spacing');
export const LETTER_SPACING_SHORT = uiText('Spacing');
export const TEXT_COLOR = uiText('Text color');
export const ALIGNMENT = uiText('Alignment');
export const AUTO = uiText('Auto');
export const ALIGN_LABELS = { left: uiText('Left'), center: uiText('Center'), right: uiText('Right'), justify: uiText('Justify') } as const;
export const RESET_TEXT_STYLES = uiText('Reset these words to the animation\u2019s own styles');
export const NOTHING_TO_RESET = uiText('Nothing to reset');
export const READING_STYLES = uiText('Reading the styles\u2026');
export const COULD_NOT_READ_STYLES = uiText('Couldn\u2019t read these words\u2019 styles.');
export const OWN_STYLE_REASON = uiText('The words here set this style themselves, so a change to the whole line wouldn\u2019t show. Ask the agent to change it.');
// The bar over the words in full screen.
export const TEXT_STYLE = uiText('Text style');
export const CUSTOM_TEXT_STYLE = uiText('Custom text style');
/** The chip menu's two panes: the film's own sizes, and the fields. */
export const STYLE_SOURCE = uiText('Source');
export const STYLES_PANE = uiText('Styles');
export const CUSTOM_PANE = uiText('Custom');
export const COMMON_SIZES = uiText('Common sizes');
export const SIZE_STYLE_NAMES = { small: uiText('Small'), body: uiText('Body'), large: uiText('Large'), extra: uiText('Extra large'), huge: uiText('Huge') } as const;
export const CLOSE = uiText('Close');
export const WEIGHT_FIXED = uiText('The weight of these words can\u2019t be changed here');
export const ONE_WEIGHT = uiText('Only one weight of this font is available in this animation');
export const NO_BOLD_WEIGHT = uiText('No bold weight of this font is available in this animation');
export const ITALIC_FIXED = uiText('The italics of these words can\u2019t be changed here');
export const alignedTo = (side: string): string => uiText('Alignment: {0}', side);
export const italicName = (weight: string): string => uiText('{0} Italic', weight);
export const WEIGHT_NAMES: Readonly<Record<number, string>> = {
  100: uiText('Thin'),
  200: uiText('Extra light'),
  300: uiText('Light'),
  400: uiText('Regular'),
  500: uiText('Medium'),
  600: uiText('Semibold'),
  700: uiText('Bold'),
  800: uiText('Extra bold'),
  900: uiText('Black'),
};
export const weightName = (weight: number): string => WEIGHT_NAMES[weight] ?? String(weight);

// Problems writing by hand
export const RECORD_FULL =
  uiText('This animation holds as many changes made by hand as it can. To make room, reset one where it was made, or use \u201cReset all changes\u201d in Properties.');
export const CHANGE_STALE = uiText('That change couldn\u2019t be saved because the animation changed meanwhile. Make it again.');
export const CANNOT_WRITE = uiText('This animation can\u2019t be changed here.');
export const ONLY_FINAL = uiText('Changes by hand apply to finished scenes only.');
export const hiddenMayShow = (count: number): string =>
  count === 1
    ? uiText('A layer that was hidden may be showing again, since the animation has changed. Hide it again if you want it hidden.')
    : uiText('{0} layers that were hidden may be showing again, since the animation has changed. Hide them again if you want them hidden.', count);

export const appearanceChangesLapsed = (count: number): string =>
  count === 1
    ? uiText('A change you made in Appearance may no longer be shown, since the animation has changed. Make it again if you still want it.')
    : uiText('{0} changes you made in Appearance may no longer be shown, since the animation has changed. Make them again if you still want them.', count);

export const textChangesLapsed = (count: number): string =>
  count === 1
    ? uiText('A change you made to how some text looks may no longer be shown, since the animation has changed. Make it again if you still want it.')
    : uiText('{0} changes you made to how text looks may no longer be shown, since the animation has changed. Make them again if you still want them.', count);

const LAPSED_WHAT: Readonly<Record<string, string>> = { fill: uiText('fill'), svgfill: uiText('fill'), ink: uiText('color'), size: uiText('scale'), radius: uiText('radius') };

/**
 * One change by hand on `name` that the film no longer shows; without a name, on a layer or on some text. A change
 * with no word of its own is called a stroke.
 */
export const changeLapsed = (key: string, name: string, layer: boolean): string =>
  uiText('The {0} you set on {1} isn\u2019t shown any more, since the animation has changed there. Set it again if you still want it.',
    LAPSED_WHAT[key] ?? uiText('stroke'), name !== '' ? `\u201c${name}\u201d` : layer ? uiText('a layer') : uiText('some text'));

// Undo labels
export const undoLabel = (what: string): string => uiText('Change {0}', what.toLowerCase());
export const UNDO_HIDE = uiText('Hide a layer');
export const UNDO_SHOW = uiText('Show a layer');
export const UNDO_RESET = uiText('Reset a layer');

// Animate
export const ANIMATE_TITLE = uiText('Animate');
export const COMES_IN = uiText('Comes in');
export const LEAVES = uiText('Leaves');
export const TIMING = uiText('Timing');
/** A slide's side, said in full to a screen reader; the row shows From and To. */
export const SLIDES_IN_FROM = uiText('Slides in from');
export const SLIDES_OUT_TO = uiText('Slides out to');
export const FROM = uiText('From');
export const TO = uiText('To');
export const LAYER_SPEED = uiText('Layer speed');
export const LAYER_SPEED_SHORT = uiText('Speed');
export const ENTER_LABELS = { fade: uiText('Fade'), slide: uiText('Slide'), pop: uiText('Pop'), type: uiText('Type') } as const;
export const LEAVE_LABELS = { fade: uiText('Fade'), slide: uiText('Slide'), shrink: uiText('Shrink'), stay: uiText('Stays') } as const;
export const SIDE_LABELS = { left: uiText('Left'), right: uiText('Right'), top: uiText('Top'), bottom: uiText('Bottom') } as const;
export const WHEN_LABELS = { earlier: uiText('Earlier'), later: uiText('Later') } as const;
export const PACE_LABELS = { slower: uiText('Slower'), faster: uiText('Faster') } as const;
/** The first item of a picker's menu: leave this as the animation has it. */
export const NO_CHANGE = uiText('No change');
export const ASK_THE_AGENT = uiText('Ask the agent');
export const STILL_UPDATING = uiText('The animation is still updating. Try again in a moment.');
export const WHAT_THE_AGENT_READS = uiText('What the agent will read');
export const CLEAR_CHOICE = uiText('Clear');
export const NOT_ON_PICTURE = uiText('This layer isn\u2019t on the picture now. Go to it so the agent can tell which one you mean.');
export const GO_TO_IT = uiText('Go to it');
export const AGENT_WORKING = uiText('The agent is working. Ask when it\u2019s done.');
export const PICK_A_CHANGE = uiText('Pick how it should move, then ask the agent.');
export const makeThis = (kind: string, changes: string): string => `Make this ${kind} ${changes}.`;
export const makeEach = (count: number, changes: string): string => `Make each of these ${count} ${changes}.`;

export const LAYER_DUPLICATED = uiText('Layer duplicated');
export const COPY_DELETED = uiText('Copy deleted');
export const UNDO_DUPLICATE = uiText('Duplicate');
export const UNDO_DELETE = uiText('Delete');
export const CANT_DUPLICATE = uiText('This layer can\u2019t be duplicated here. Ask the agent to duplicate it.');
export const CANT_HIDE = uiText('This layer can\u2019t be hidden here. Ask the agent to hide it.');
export const LOCKED_ROW = uiText('locked');
export const unlockLayer = (name: string): string => uiText('Unlock {0}', name);
export const layerHidden = (name: string): string => uiText('{0} hidden', name);
export const PLAY_VIDEO = uiText('Play video');
/** The turn shown beside a layer while it turns. */
export const turnDegrees = (degrees: number): string => `${degrees.toLocaleString()}°`;
