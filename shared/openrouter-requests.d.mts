export const OPENROUTER_NEWS_DAY_CAP: number;
export const OPENROUTER_UNAVAILABLE_COOLDOWN_MS: number;
export function fetchLlm(input: URL | Request | string, init?: RequestInit, transport?: typeof fetch, stage?: string): Promise<Response>;
