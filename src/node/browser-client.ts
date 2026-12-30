/** Only these commands cross the attempt's control socket. No CDP endpoint or host credentials. */
export interface BrowserPage {
  goto(url: string): Promise<void>;
  /** Static HTML fixture for an offline browser. */
  setContent(html: string): Promise<void>;
  title(): Promise<string>;
  textContent(selector: string): Promise<string | null>;
  close(): Promise<void>;
}

export interface BrowserClient {
  newPage(): Promise<BrowserPage>;
}

export function createBrowserClient(bp: { browser(request: unknown): Promise<unknown> }): BrowserClient {
  return {
    async newPage() {
      const page = await bp.browser({ op: 'newPage' });
      if (!Number.isSafeInteger(page)) throw new Error('invalid browser page');
      const call = (op: string, value?: string) => bp.browser({ op, page, value });
      return {
        async goto(url) { await call('goto', url); },
        async setContent(html) { await call('setContent', html); },
        async title() { return await call('title') as string; },
        async textContent(selector) { return await call('textContent', selector) as string | null; },
        async close() { await call('close'); },
      };
    },
  };
}
