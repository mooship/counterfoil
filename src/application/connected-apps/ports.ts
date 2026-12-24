import type { Authorisation } from '../ports/authorisation.ts';
import type { ConnectedAppStore } from '../ports/connected-apps.ts';
import type { SignInPorts } from '../sign-in/ports.ts';

export type ConnectPorts = SignInPorts & {
  apps: ConnectedAppStore;
  authorisation: Authorisation;
};
