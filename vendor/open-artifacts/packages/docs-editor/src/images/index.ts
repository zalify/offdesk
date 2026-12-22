/** Pictures: pasting, dropping and picking them, the bar over a selected one, its alt text, size, crop and width, the picture shown larger, and a generated one made again. */
import { fillSlot } from '../app/slots.ts';
import { addEditorExtension } from '../editor/DocEditor.tsx';
import { setImagePicker, setVideoLinkOpener } from '../insert/image.ts';
import { AltTextDialog } from './AltTextDialog.tsx';
import { ImageLayer } from './ImageLayer.tsx';
import { PictureView } from './PictureView.tsx';
import { RegenerateDialog } from './RegenerateDialog.tsx';
import { imagePlugins } from './plugin.ts';
import { removedSaidPlugin } from './removed-said.ts';
import { addImageFiles } from './upload.ts';
import { VideoLinkDialog } from './VideoLinkDialog.tsx';
import { openVideoLink } from './video-link.ts';
import './images.css';

export { canAddImages, pickImage } from './upload.ts';

addEditorExtension({ plugins: imagePlugins });
addEditorExtension({ plugins: () => [removedSaidPlugin()] });
fillSlot('layer', 'images', ImageLayer, 30);
fillSlot('overlay', 'images-alt-text', AltTextDialog, 30);
fillSlot('overlay', 'images-view', PictureView, 31);
fillSlot('overlay', 'images-video-link', VideoLinkDialog, 32);
fillSlot('overlay', 'images-regenerate', RegenerateDialog, 33);
setImagePicker((files, view) => {
  addImageFiles(view, files, undefined, true);
});
setVideoLinkOpener(() => openVideoLink());
