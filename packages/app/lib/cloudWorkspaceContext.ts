// The signed-in Cloud workspace, for parts deep in the tree that need it now and then
// (sharing a draft from a card's menu), so it isn't passed through every screen.
import { createContext, useContext } from "react";
import type { CloudWorkspaceState } from "./cloudClient";

export const CloudWorkspaceContext = createContext<CloudWorkspaceState | null>(null);

export const useCloudWorkspaceContext = () => useContext(CloudWorkspaceContext);
