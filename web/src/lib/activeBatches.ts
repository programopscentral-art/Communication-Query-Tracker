import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { loadActiveBatches } from "@/lib/batches";

/** Today's active batches (for "All batches (2024, 2025, 2026)"), read once per request. */
export const getActiveBatches = cache(async (): Promise<string[]> => loadActiveBatches(await createClient()));
