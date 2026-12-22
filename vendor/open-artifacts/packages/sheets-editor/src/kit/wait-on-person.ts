import * as React from 'react';
import type { WaitOnPerson } from '../agent/activity.ts';
import { AGENT_NOT_AT_WORK } from '../debug/start.ts';

/** Whether the agent's turn waits on the person, for parts of the page that hold still while it does. */
export const WaitOnPersonContext = React.createContext<WaitOnPerson>(AGENT_NOT_AT_WORK);
