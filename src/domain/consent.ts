/** What the page at /authorize is to show. The Worker writes it into the page that it sends. */
export type Consent =
  | { kind: 'signed_out'; instanceName: string }
  | {
      kind: 'problem';
      message: string;
      /** The same request, to be tried again. Always an address of this app. */
      retry: string | null;
    }
  | {
      kind: 'ask';
      /** What the owner calls this place, so that it is clear which library is meant. */
      instanceName: string;
      /** What the app calls itself, which proves nothing. */
      clientName: string;
      /** The site that publishes the app's details, or null if it only registered itself. */
      publishedBy: string | null;
      /** Where the browser goes with the key to the library. */
      redirectHost: string;
      /** Whether that is a program on the owner's own computer. */
      isLocal: boolean;
      wantsToWrite: boolean;
      /** Shows that the answer comes from this page. */
      token: string;
    };
