import { createContext, type Dispatch, type SetStateAction } from 'react';

export interface InspectedPlayerContextValue {
  inspectedPlayerId: string | null;
  setInspectedPlayerId: Dispatch<SetStateAction<string | null>>;
}

const inspectedPlayerContext = createContext<InspectedPlayerContextValue>({
  inspectedPlayerId: null,
  setInspectedPlayerId: () => undefined,
});

export default inspectedPlayerContext;
