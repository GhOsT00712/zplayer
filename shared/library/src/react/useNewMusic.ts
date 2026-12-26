import { useEffect, useState } from 'react';
import type { NewMusic } from '../core/model';
import { useLibraryContext } from './LibraryProvider';

/** Saved new releases, re-read when a check finds more. Undefined until the first read. */
export function useNewMusic(): NewMusic | undefined {
  const { library } = useLibraryContext();
  const [value, setValue] = useState<NewMusic>();
  useEffect(() => {
    if (!library) return;
    let live = true;
    const read = () => void library.newMusic().then((next) => { if (live) setValue(next); }, () => {});
    read();
    const stop = library.subscribeNewMusic(read);
    return () => {
      live = false;
      stop();
    };
  }, [library]);
  return value;
}
