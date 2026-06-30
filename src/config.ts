// Runtime configuration from the environment.
export interface Config {
  port: number;
  // serviceId assigned by the platform when the service was registered.
  serviceId: string;
  // platformBaseUrl is the Service Constructor gateway, used to POST the async
  // callback (/v1/services/callback).
  platformBaseUrl: string;
  // quoteTtlSeconds bounds how long a signed quote stays valid.
  quoteTtlSeconds: number;
  // acceptedCurrencyIds the service accepts (must match its receiving wallets
  // in the registry).
  acceptedCurrencyIds: number[];
}

export function loadConfig(): Config {
  return {
    port: Number(process.env.PORT ?? 4000),
    serviceId: process.env.SERVICE_ID ?? "",
    platformBaseUrl: process.env.PLATFORM_BASE_URL ?? "http://localhost:8080",
    quoteTtlSeconds: Number(process.env.QUOTE_TTL_SECONDS ?? 120),
    acceptedCurrencyIds: (process.env.ACCEPTED_CURRENCY_IDS ?? "1")
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n)),
  };
}
