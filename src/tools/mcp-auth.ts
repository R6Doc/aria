import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { OAuthClientProvider, OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js';
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import { ARIA_HOME, readIfExists, writeFileAtomic } from '../utils/paths.js';
import { log } from '../utils/logger.js';

/**
 * OAuth for remote MCP servers (MCP spec: RFC 9728 discovery, PKCE, dynamic client
 * registration). Client registrations and tokens persist in ~/.aria/mcp-auth.json,
 * keyed by server name, so the browser sign-in happens only once; afterwards the
 * SDK transparently uses/refreshes the stored tokens.
 *
 * Flow: the SDK transport gets a 401 -> calls redirectToAuthorization -> we open the
 * browser and start a localhost callback server -> the transport throws
 * UnauthorizedError -> the caller awaits waitForCode() and hands the code to
 * transport.finishAuth(), which exchanges it for tokens via saveTokens.
 */

const DEFAULT_CALLBACK_PORT = 8765;
const AUTH_TIMEOUT_MS = 5 * 60 * 1000;

export const mcpAuthFile = () => `${ARIA_HOME}/mcp-auth.json`;

interface StoredAuth {
  clientInformation?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  codeVerifier?: string;
  discoveryState?: OAuthDiscoveryState;
}

function loadAll(): Record<string, StoredAuth> {
  const raw = readIfExists(mcpAuthFile());
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, StoredAuth>;
  } catch (e) {
    log('error', `mcp-auth.json unreadable: ${(e as Error).message}`);
    return {};
  }
}

function saveAll(all: Record<string, StoredAuth>): void {
  writeFileAtomic(mcpAuthFile(), JSON.stringify(all, null, 2));
}

/** True if this server already has stored OAuth tokens. */
export function hasMcpCredentials(server: string): boolean {
  return Boolean(loadAll()[server]?.tokens);
}

/** Forget stored OAuth credentials for a server (forces a fresh sign-in). */
export function clearMcpCredentials(server: string): void {
  const all = loadAll();
  delete all[server];
  saveAll(all);
}

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'darwin'
      ? ['open', [url]]
      : process.platform === 'win32'
        ? ['cmd', ['/c', 'start', '', url]]
        : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', (e) => log('error', `could not open browser: ${e.message}`));
    child.unref();
  } catch (e) {
    log('error', `could not open browser: ${(e as Error).message}`);
  }
}

export interface McpAuthProvider {
  provider: OAuthClientProvider;
  /**
   * Resolves with the authorization code once the browser redirects back to the
   * localhost callback. Safe to call before or after redirectToAuthorization fired.
   */
  waitForCode(): Promise<string>;
}

/**
 * Build the OAuth provider for one remote MCP server.
 *
 * `redirectToAuthorization` opens the browser and starts the callback server, then
 * returns immediately; the code is retrieved via `waitForCode()`.
 */
export function makeAuthProvider(server: string, url: string, port = DEFAULT_CALLBACK_PORT): McpAuthProvider {
  const redirectUrl = `http://localhost:${port}/callback`;
  const clientMetadata: OAuthClientMetadata = {
    client_name: 'Aria',
    redirect_uris: [redirectUrl],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    // No token_endpoint_auth_method: servers differ (Figma only offers client_secret_basic/post), so we
    // accept whatever the registration returns and the SDK authenticates accordingly.
  };
  // Sent with the sign-in link and checked on the callback (CSRF protection; Figma requires it).
  let state = randomBytes(16).toString('hex');

  const read = (): StoredAuth => loadAll()[server] ?? {};
  const write = (patch: Partial<StoredAuth>): void => {
    const all = loadAll();
    all[server] = { ...all[server], ...patch };
    saveAll(all);
  };

  let codePromise: Promise<string> | undefined;

  function startCallback(): Promise<string> {
    if (codePromise) return codePromise;
    codePromise = new Promise<string>((resolve, reject) => {
      let done = false;
      let serverRef: http.Server;
      let timer: NodeJS.Timeout;
      const finish = (err?: Error, code?: string): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          serverRef?.close();
        } catch {
          /* already closed */
        }
        if (err) codePromise = undefined; // a later attempt starts a fresh callback server
        if (err) reject(err);
        else resolve(code as string);
      };
      timer = setTimeout(() => finish(new Error('OAuth timed out after 5 minutes')), AUTH_TIMEOUT_MS);
      timer.unref();
      serverRef = http.createServer((req, res) => {
        // Close the socket after each response: a reused keep-alive connection would otherwise send a
        // retried sign-in to this (finished) server instead of the new one.
        res.setHeader('Connection', 'close');
        const u = new URL(req.url ?? '/', 'http://localhost');
        if (u.pathname !== '/callback') {
          res.writeHead(404).end();
          return;
        }
        const code = u.searchParams.get('code');
        const error = u.searchParams.get('error');
        if (u.searchParams.get('state') !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html' }).end('<html><body><h1>Sign-in link mismatch</h1><p>Start the sign-in again from Aria.</p></body></html>');
          finish(new Error('OAuth callback had the wrong state (stale or forged sign-in link)'));
        } else if (error) {
          res.writeHead(400, { 'Content-Type': 'text/html' }).end(`<html><body><h1>Authorization failed</h1><p>${error}</p></body></html>`);
          finish(new Error(`OAuth failed: ${error}`));
        } else if (code) {
          res
            .writeHead(200, { 'Content-Type': 'text/html' })
            .end('<html><body><h1>Authorized ✓</h1><p>You can close this tab and return to Aria.</p></body></html>');
          finish(undefined, code);
        } else {
          res.writeHead(400).end('missing code');
          finish(new Error('OAuth callback had no code'));
        }
      });
      serverRef.on('error', (e) => finish(e));
      serverRef.listen(port, '127.0.0.1', () => {
        const a = serverRef.address() as AddressInfo;
        log('info', `MCP ${server}: waiting for OAuth callback on http://localhost:${a.port}/callback`);
      });
    });
    return codePromise;
  }

  const provider: OAuthClientProvider = {
    get redirectUrl() {
      return redirectUrl;
    },
    get clientMetadata() {
      return clientMetadata;
    },
    state() {
      state = randomBytes(16).toString('hex');
      return state;
    },
    clientInformation() {
      return read().clientInformation;
    },
    saveClientInformation(ci: OAuthClientInformationMixed) {
      write({ clientInformation: ci });
    },
    tokens() {
      return read().tokens;
    },
    saveTokens(t: OAuthTokens) {
      write({ tokens: t });
    },
    saveCodeVerifier(v: string) {
      write({ codeVerifier: v });
    },
    codeVerifier() {
      const v = read().codeVerifier;
      if (!v) throw new Error('no PKCE code verifier stored');
      return v;
    },
    saveDiscoveryState(s: OAuthDiscoveryState) {
      write({ discoveryState: s });
    },
    discoveryState() {
      return read().discoveryState;
    },
    invalidateCredentials(scope) {
      const all = loadAll();
      const cur = all[server];
      if (!cur) return;
      if (scope === 'all') delete all[server];
      else {
        if (scope === 'client') delete cur.clientInformation;
        if (scope === 'tokens') delete cur.tokens;
        if (scope === 'verifier') delete cur.codeVerifier;
        if (scope === 'discovery') delete cur.discoveryState;
      }
      saveAll(all);
    },
    redirectToAuthorization(authorizationUrl: URL) {
      log('info', `MCP ${server}: opening browser for sign-in`);
      openBrowser(authorizationUrl.toString());
      startCallback();
    },
  };

  return { provider, waitForCode: startCallback };
}