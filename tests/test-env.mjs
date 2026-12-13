/**
 * Guard for database integration tests.
 * Refuses to run against the primary/production Supabase project — requires
 * dedicated TEST_SUPABASE_URL, TEST_SUPABASE_ANON_KEY, and TEST_SUPABASE_SERVICE_ROLE_KEY.
 */
export function getTestSupabaseConfig() {
  const url = process.env.TEST_SUPABASE_URL?.trim();
  const anon = process.env.TEST_SUPABASE_ANON_KEY?.trim();
  const service = process.env.TEST_SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !anon || !service) {
    throw new Error(
      "Database tests require a separate test Supabase project (TEST_SUPABASE_URL, TEST_SUPABASE_ANON_KEY, TEST_SUPABASE_SERVICE_ROLE_KEY)."
    );
  }

  const appUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (appUrl && url === appUrl) {
    throw new Error(
      "Refusing to run database tests against NEXT_PUBLIC_SUPABASE_URL. Configure a separate TEST_SUPABASE_URL."
    );
  }

  return { url, anon, service };
}
