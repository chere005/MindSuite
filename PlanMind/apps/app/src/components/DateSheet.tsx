import { Dialog } from './Dialog';
import { Txt } from '../ui';

/** TODO(port): the DOM app's DateSheet (calendar, Monday-to-Sunday list, month grid). */
export function DateSheet({ close }: { close: () => void }) { return <Dialog label="Choose a date" onClose={close}><Txt>DateSheet</Txt></Dialog>; }
