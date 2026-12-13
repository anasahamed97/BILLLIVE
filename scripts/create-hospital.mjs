/**
 * BillLive — scripts/create-hospital.mjs
 *
 * Interactive first-time setup script.
 * Creates one hospital (is_demo = false) and its first administrator account
 * from values typed at run time. Safe to run twice (idempotent).
 *
 * Usage:
 *   node --env-file=.env.local scripts/create-hospital.mjs
 */

import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error(
    "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment."
  );
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function promptRequired(rl, label) {
  while (true) {
    const val = (await rl.question(label)).trim();
    if (val.length > 0) return val;
    console.log("  Value is required.");
  }
}

async function main() {
  const rl = readline.createInterface({ input, output });
  try {
    console.log("\nBillLive — First-Time Hospital & Admin Setup\n");

    const hospitalName = await promptRequired(rl, "Hospital name: ");
    const hospitalAddress = (await rl.question("Hospital address (optional): ")).trim();
    const adminName = await promptRequired(rl, "First admin full name: ");
    const adminEmail = (await promptRequired(rl, "First admin email: ")).toLowerCase();

    let adminPassword = "";
    while (adminPassword.length < 8) {
      adminPassword = await promptRequired(rl, "First admin password (min 8 chars): ");
      if (adminPassword.length < 8) {
        console.log("  Password must be at least 8 characters.");
      }
    }

    // 1. Idempotently find or create hospital
    const { data: existingHosp, error: hospFindErr } = await admin
      .from("hospitals")
      .select("id, name")
      .eq("name", hospitalName)
      .maybeSingle();
    if (hospFindErr) throw new Error(`Hospital lookup failed: ${hospFindErr.message}`);

    let hospitalId = existingHosp?.id;
    if (!hospitalId) {
      const { data: createdHosp, error: hospCreateErr } = await admin
        .from("hospitals")
        .insert({
          name: hospitalName,
          address: hospitalAddress,
          is_demo: false,
        })
        .select("id")
        .single();
      if (hospCreateErr) throw new Error(`Hospital creation failed: ${hospCreateErr.message}`);
      hospitalId = createdHosp.id;
      console.log(`\nCreated hospital "${hospitalName}" (${hospitalId})`);
    } else {
      console.log(`\nUsing existing hospital "${hospitalName}" (${hospitalId})`);
    }

    // 2. Idempotently find or create auth user
    let userId = null;
    let page = 1;
    while (!userId) {
      const { data: listData, error: listErr } = await admin.auth.admin.listUsers({
        page,
        perPage: 200,
      });
      if (listErr) throw new Error(`Auth user lookup failed: ${listErr.message}`);
      const match = listData.users.find((u) => u.email?.toLowerCase() === adminEmail);
      if (match) {
        userId = match.id;
        break;
      }
      if (listData.users.length < 200) break;
      page += 1;
    }

    if (!userId) {
      const { data: authCreated, error: authErr } = await admin.auth.admin.createUser({
        email: adminEmail,
        password: adminPassword,
        email_confirm: true,
        user_metadata: { full_name: adminName },
      });
      if (authErr || !authCreated.user) {
        throw new Error(`Admin user creation failed: ${authErr?.message || "Unknown error"}`);
      }
      userId = authCreated.user.id;
      console.log(`Created auth user for ${adminEmail}`);
    } else {
      console.log(`Using existing auth user for ${adminEmail}`);
    }

    // 3. Upsert admin profile
    const { error: profErr } = await admin.from("profiles").upsert({
      id: userId,
      hospital_id: hospitalId,
      department_id: null,
      full_name: adminName,
      email: adminEmail,
      role: "admin",
      active: true,
    });
    if (profErr) throw new Error(`Profile upsert failed: ${profErr.message}`);

    console.log("\nSetup complete.");
    console.log("Next steps:");
    console.log("  1. Sign in at /login with your admin email and password.");
    console.log("  2. Create departments under Admin -> Departments.");
    console.log("  3. Add services & prices under Admin -> Price Catalogue.");
    console.log("  4. Provision staff & billing accounts under Admin -> Staff & Roles.");
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error("\nSetup failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
