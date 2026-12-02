import type React from 'react';

/** Native draws a layer where it stands (an RN Modal is its own window already); the web build (portal.web.ts) moves it to the page's body. */
export function toBody(node: React.ReactElement): React.ReactElement { return node; }
