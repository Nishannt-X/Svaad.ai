import { demoClient } from "./demo";
import { serviceClient, serviceConfigured } from "./service";
import type { KitchenClient } from "./types";

export { apiUrl, wsUrl, request, ApiError } from "./service";
export type { KitchenClient, ListingFilter, AuthMode, SignUpInput } from "./types";

/** Demo adapter unless a service origin is configured at build time. */
export const client: KitchenClient = serviceConfigured ? serviceClient : demoClient;
export const serviceMode = serviceConfigured;
