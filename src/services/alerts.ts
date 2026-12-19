import type { GetAlertsResponse } from '@/generated/client/worldmonitor/world_overview/v1/service_client';
import { WorldOverviewServiceClient } from '@/services/generated-rpc-clients';
import { getRpcBaseUrl } from '@/services/rpc-client';

export type { Alert, AlertSource, GetAlertsResponse } from '@/generated/client/worldmonitor/world_overview/v1/service_client';

const client = new WorldOverviewServiceClient(getRpcBaseUrl(), { fetch: (...args) => globalThis.fetch(...args) });

/** Load the alert list on demand. Every state is requested so the panel can filter without another call. */
export function loadAlerts(): Promise<GetAlertsResponse> {
  return client.getAlerts({ kind: '', status: '', limit: 400 });
}
