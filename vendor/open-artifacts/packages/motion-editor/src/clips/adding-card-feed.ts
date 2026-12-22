import { useAddingCard } from '../timeline/adding-store.ts';
import { useAddVideo, type AddVideoState } from './add-video.ts';

function cardOf(state: AddVideoState): ReturnType<typeof useAddingCard.getState>['card'] {
  if (!state.open || !state.placing || (state.phase !== 'preparing' && state.phase !== 'saving') || state.file === null) return null;
  return { after: state.after, seconds: state.end - state.start, name: state.file.name, progress: state.phase === 'saving' ? 1 : state.progress };
}

/** Keeps the strip's card of the video being added in step with the add dialog. */
export function feedAddingCard(): () => void {
  const feed = (state: AddVideoState): void => {
    const card = cardOf(state);
    const now = useAddingCard.getState().card;
    if (card === null ? now === null : now !== null && now.after === card.after && now.seconds === card.seconds && now.name === card.name && now.progress === card.progress) return;
    useAddingCard.setState({ card });
  };
  feed(useAddVideo.getState());
  const stop = useAddVideo.subscribe(feed);
  return () => {
    stop();
    useAddingCard.setState({ card: null });
  };
}
