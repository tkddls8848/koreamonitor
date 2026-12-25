export {
  hasRedistributableProviderAttribution,
  isOpenSkyProvider,
} from '../../shared/provider-redistribution';

/**
 * True for API-key calls. Anonymous
 * browser sessions use a `wms_` token and remain on the dashboard product
 * path, where providers that are licensed for display can still be used.
 */
export function requiresRedistributableProviders(request: Request | undefined): boolean {
  if (!request) return false;

  const apiKey = request.headers.get('X-KoreaMonitor-Key') || request.headers.get('X-Api-Key') || '';
  return apiKey.length > 0 && !apiKey.startsWith('wms_');
}

/**
 * Direct RPC responses are programmatic surfaces even when the caller presents
 * a browser-session token. Anonymous clients can mint and replay `wms_` tokens,
 * so that prefix cannot grant access to display-only provider values.
 */
export function requiresRedistributableProvidersForDirectRpc(
  request: Request | undefined,
): boolean {
  return request !== undefined;
}
