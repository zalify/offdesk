/**
 * The bar over a selected picture: Replace, Crop, Align and its caption for writers, then Comment and React, then a menu
 * to copy or download it, describe it, caption it, make a generated one again, size it or remove it.
 */
import { hostedVideoOf } from '@openartifactsai/docs-core';
import { useExportAllowed, Card, ChromeButton, ChromeDivider, ChromeMenu, ChromeMenuItem, ChromeMenuSeparator, ChromeSubmenu, TipButton } from '@openartifactsai/editor-kit/react';
import { announce, assertMayExport, saveFile } from '@openartifactsai/editor-kit';
import { AlignCenter, AlignLeft, AlignRight, Captions, ChevronDown, Copy, Crop, Download, Ellipsis, Expand, ExternalLink, ImageUp, Link, Link2, Maximize2, Sparkles, Trash2, Type } from 'lucide-react';
import { type FocusEvent, type MouseEvent, type ReactNode, useEffect, useState } from 'react';
import { editorActions } from '../app/actions.ts';
import { type SelectionActionKey, useSelectionActions } from '../app/selection-actions.ts';
import { formatChord } from '../selbar/chords.ts';
import { useEditor } from '../editor/format.ts';
import { AnchoredMenu } from '../tables/AnchoredMenu.tsx';
import { session } from '../app/session.ts';
import { getDocs } from '../app/store.ts';
import { mayExportDoc } from '../topbar/export.ts';
import { cropOf } from '../editor/node-views.ts';
import { useProposedEdits } from '../suggest/mode.ts';
import { type ImageAlign, IMAGE_ALIGNS, canViewLarger, copyImage, deleteImage, downloadImage, findTarget, imageAlignOf, onPicture, openAltText, removeHiddenCropPart, setImageAlign, setImageSize, startCrop, viewLarger } from './actions.ts';
import { CAPTION_WORDS, addCaption, captionAction, editCaption, removeCaption } from './captions.ts';
import { IMAGE_SIZES, showsVideo, sizeOf } from './geometry.ts';
import { type ImageTarget, getImages, setImages, useImages } from './store.ts';
import { canAddImages, replaceImage } from './upload.ts';
import { openVideoLink } from './video-link.ts';
import { openRegenerate, useRegenerateOffer } from './regenerate.ts';
import type { MediaBox } from './useMediaBox.ts';

/** Height of the bar and its gap to the picture. */
const BAR_HEIGHT = 36;
const GAP = 8;

/** Keeps the editor's selection (and its keyboard) while a button of the bar is pressed. */
const keepSelection = (event: MouseEvent) => event.preventDefault();

/** Saves a downloaded picture where the doc's exports go, when the person may export. */
async function saveImage(name: string, data: Blob): Promise<void> {
  const { downloads } = session();
  await assertMayExport(downloads);
  await saveFile(downloads, name, data);
}

const ALIGN_ICONS: Record<ImageAlign, typeof AlignLeft> = { left: AlignLeft, center: AlignCenter, right: AlignRight };

/** Comment and React, as the selection toolbar offers them, for the picture. */
const PICTURE_ACTIONS: readonly SelectionActionKey[] = ['comment', 'react'];

function downloadSelected(target: ImageTarget): void {
  const { project, activeTab } = getDocs();
  void downloadImage(target, project?.files.find(file => file.id === activeTab)?.name, saveImage);
}

export function ImageToolbar({ target, box, writable, onMenu }: { target: ImageTarget; box: MediaBox; writable: boolean; onMenu: (open: boolean) => void }): ReactNode {
  const [menuOpen, setMenuOpen] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [alignOpen, setAlignOpen] = useState(false);
  const [pointer, setPointer] = useState<{ left: number; top: number } | null>(null);
  useEditor(each => each.state);
  const actions = useSelectionActions(each => each.actions);
  const found = findTarget(target);
  const node = found?.node ?? null;
  const align = imageAlignOf(node);
  const AlignIcon = ALIGN_ICONS[align];
  const video = showsVideo(node?.attrs);
  const hosted = hostedVideoOf(node?.attrs);
  const caption = writable && found ? captionAction(found.view.state, found.pos) : null;
  const offered = PICTURE_ACTIONS.flatMap(key => {
    const action = actions[key];
    return action?.available() ? [{ key, action }] : [];
  });
  const below = box.top < BAR_HEIGHT + GAP;
  const style = {
    left: box.left + box.width / 2,
    top: below ? box.top + box.height + GAP : box.top - GAP,
    transform: below ? 'translateX(-50%)' : 'translate(-50%, -100%)',
  };
  // The bar stays up while its menu is open or a part of it has the keyboard, as the editor then doesn't.
  useEffect(() => {
    onMenu(menuOpen || alignOpen || focusWithin || !!pointer);
    return () => onMenu(false);
  }, [menuOpen, alignOpen, focusWithin, pointer, onMenu]);
  // A right-click on the picture asks for this menu.
  const menuFor = useImages(state => state.menuFor);
  useEffect(() => {
    if (!menuFor || menuFor.tab !== target.tab || menuFor.pos !== target.pos || menuFor.blob !== target.blob) return;
    setImages({ menuFor: null });
    setPointer({ left: menuFor.left, top: menuFor.top });
  }, [menuFor, target]);
  const openMenu = (open: boolean) => {
    setMenuOpen(open);
    if (open) return;
    // Once the menu has closed, the keyboard goes back to the picture, unless what was chosen opened a place of its own.
    setTimeout(() => {
      const images = getImages();
      if (!images.alt && !images.crop && !images.view && !images.link) findTarget(target)?.view.focus();
    });
  };
  const leave = (event: FocusEvent) => {
    if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setFocusWithin(false);
  };

  return (
    <>
      <Card className="doc-image-bar absolute z-30 p-1" style={style} role="toolbar" aria-label="Image actions" onMouseDown={keepSelection} onFocus={() => {
          setFocusWithin(true);
          onMenu(true);
        }} onBlur={leave} data-image-bar="">
        {writable ? (
          <>
            {hosted ? (
              <TipButton tip="Change video link" aria-label="Change video link" square onClick={() => openVideoLink(target)}>
                <Link2 className="size-4" strokeWidth={1.75} />
              </TipButton>
            ) : canAddImages() ? (
              <TipButton tip={video ? 'Replace video' : 'Replace image'} aria-label={video ? 'Replace video' : 'Replace image'} square onClick={() => void replaceImage(found?.pos ?? target.pos)}>
                <ImageUp className="size-4" strokeWidth={1.75} />
              </TipButton>
            ) : null}
            {video ? null : (
              <TipButton tip="Crop" aria-label="Crop image" square onClick={() => startCrop(target)}>
                <Crop className="size-4" strokeWidth={1.75} />
              </TipButton>
            )}
            <ChromeMenu
              open={alignOpen}
              onOpenChange={setAlignOpen}
              mark="data-image-bar"
              tip={{ label: 'Align' }}
              trigger={
                <ChromeButton aria-label="Align" className="gap-0 pl-1.5 pr-0.5" pressed={alignOpen} data-testid="image-align">
                  <AlignIcon className="size-4" strokeWidth={1.75} />
                  <ChevronDown className="size-3" strokeWidth={1.75} />
                </ChromeButton>
              }
            >
              {IMAGE_ALIGNS.map(each => {
                const Icon = ALIGN_ICONS[each.value];
                return (
                  <ChromeMenuItem key={each.value} icon={<Icon className="size-4" />} checked={align === each.value} checkAt="end" onSelect={() => setImageAlign(target, each.value)}>
                    {each.label}
                  </ChromeMenuItem>
                );
              })}
            </ChromeMenu>
            {caption ? (
              <TipButton
                tip={caption === 'add' ? CAPTION_WORDS.add : CAPTION_WORDS.edit}
                aria-label={caption === 'add' ? CAPTION_WORDS.add : CAPTION_WORDS.edit}
                square
                data-testid="image-caption"
                onClick={() => {
                  if (onPicture(target, caption === 'add' ? addCaption : editCaption) && caption === 'add') announce(CAPTION_WORDS.placeholder);
                }}
              >
                <Captions className="size-4" strokeWidth={1.75} />
              </TipButton>
            ) : null}
            <ChromeDivider />
          </>
        ) : null}
        {offered.length ? (
          <>
            {offered.map(({ key, action }) => {
              const Icon = action.icon;
              return (
                <TipButton key={key} tip={action.label} shortcut={action.shortcut} aria-label={action.label} square onClick={event => action.run(event.currentTarget)}>
                  <Icon className="size-4" />
                </TipButton>
              );
            })}
            <ChromeDivider />
          </>
        ) : null}
        <ChromeMenu
          open={menuOpen}
          onOpenChange={openMenu}
          align="end"
          mark="data-image-bar"
          trigger={
            <TipButton tip="More actions" aria-label="More actions" square pressed={menuOpen}>
              <Ellipsis className="size-4" strokeWidth={1.75} />
            </TipButton>
          }
        >
          <PictureMenuItems target={target} writable={writable} />
        </ChromeMenu>
      </Card>
      {pointer ? (
        <AnchoredMenu
          left={pointer.left}
          top={pointer.top}
          open
          mark="data-image-bar"
          onClose={() => {
            setPointer(null);
            openMenu(false);
          }}
        >
          <PictureMenuItems target={target} writable={writable} />
        </AnchoredMenu>
      ) : null}
    </>
  );
}

/** What a picture's menu holds, from the bar's More button or a right-click on the picture. */
function PictureMenuItems({ target, writable }: { target: ImageTarget; writable: boolean }): ReactNode {
  const allowed = useExportAllowed(session().downloads);
  const suggesting = useProposedEdits();
  useEditor(each => each.state);
  const found = findTarget(target);
  const node = found?.node ?? null;
  const size = sizeOf(node?.attrs.width);
  const caption = writable && found ? captionAction(found.view.state, found.pos) : null;
  // A video has no picture to copy, crop or describe: its menu sizes, places and removes it.
  const video = showsVideo(node?.attrs);
  const hosted = hostedVideoOf(node?.attrs);
  const hasHiddenCrop = !video && !suggesting && !!cropOf(node?.attrs.crop);
  // A generated picture (one with a provenance record) can be made again; an ordinary photo gets nothing new.
  const regenerate = useRegenerateOffer(writable && !video && !suggesting ? node?.attrs.blob : null);
  return (
    <>
      {canViewLarger(node) ? (
        <ChromeMenuItem icon={<Expand className="size-4" />} onSelect={() => viewLarger(target)}>
          View larger
        </ChromeMenuItem>
      ) : null}
      {hosted ? (
        <ChromeMenuItem icon={<ExternalLink className="size-4" />} onSelect={() => window.open(hosted.url, '_blank', 'noopener,noreferrer')}>
          Open on YouTube
        </ChromeMenuItem>
      ) : null}
      {video ? null : (
        <ChromeMenuItem icon={<Copy className="size-4" />} onSelect={() => copyImage(target)}>
          Copy image
        </ChromeMenuItem>
      )}
      {allowed && mayExportDoc() && !video ? (
        <ChromeMenuItem icon={<Download className="size-4" />} onSelect={() => downloadSelected(target)}>
          Download image
        </ChromeMenuItem>
      ) : null}
      <ChromeMenuItem icon={<Link className="size-4" />} shortcut={formatChord('Mod-Alt-l')} onSelect={() => editorActions.copyPlaceLink()}>
        Copy link to selection
      </ChromeMenuItem>
      {writable ? (
        <>
          {hosted ? (
            <ChromeMenuItem icon={<Link2 className="size-4" />} onSelect={() => openVideoLink(target)}>
              Change video link
            </ChromeMenuItem>
          ) : null}
          {video ? null : (
            <ChromeMenuItem icon={<Type className="size-4" />} onSelect={() => openAltText(target)}>
              Edit alt text
            </ChromeMenuItem>
          )}
          {regenerate ? (
            <ChromeMenuItem icon={<Sparkles className="size-4" />} onSelect={() => openRegenerate(target, regenerate)}>
              Regenerate image…
            </ChromeMenuItem>
          ) : null}
          {hasHiddenCrop ? (
            <ChromeMenuItem icon={<Crop className="size-4" />} onSelect={() => void removeHiddenCropPart(target)}>
              Remove hidden part
            </ChromeMenuItem>
          ) : null}
          {caption === 'edit' ? (
            <ChromeMenuItem icon={<Captions className="size-4" />} onSelect={() => onPicture(target, removeCaption) && announce(CAPTION_WORDS.removed)}>
              {CAPTION_WORDS.remove}
            </ChromeMenuItem>
          ) : null}
          <ChromeSubmenu label={video ? 'Set video size' : 'Set image size'} icon={<Maximize2 className="size-4" />} mark="data-image-bar">
            {IMAGE_SIZES.map(item => (
              <ChromeMenuItem key={item.width} checked={size === item.width} onSelect={() => setImageSize(target, item.width)}>
                {item.label}
              </ChromeMenuItem>
            ))}
          </ChromeSubmenu>
          <ChromeMenuSeparator />
          <ChromeMenuItem danger icon={<Trash2 className="size-4" />} onSelect={() => deleteImage(target)}>
            {video ? 'Remove video' : 'Remove image'}
          </ChromeMenuItem>
        </>
      ) : null}
    </>
  );
}
