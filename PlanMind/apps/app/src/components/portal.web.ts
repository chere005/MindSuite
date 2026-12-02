import type React from 'react';
import { createPortal } from 'react-dom';

/**
 * A layer over the whole page (a modal window) drawn at the end of the body, as the DOM app's <dialog> was: no ancestor's stacking context
 * (the top bar's, the sidebar's) can put anything over its backdrop. React context still reaches it through the portal.
 */
export function toBody(node: React.ReactElement): React.ReactElement { return createPortal(node, document.body) as React.ReactElement; }
