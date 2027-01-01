export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");

  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed"
    });
  }

  const checks = {
    SUPABASE_URL: Boolean(process.env.SUPABASE_URL),

    SUPABASE_PUBLISHABLE_KEY: Boolean(
      process.env.SUPABASE_PUBLISHABLE_KEY
    ),

    SUPABASE_ANON_KEY: Boolean(
      process.env.SUPABASE_ANON_KEY
    ),

    SUPABASE_SERVICE_ROLE_KEY: Boolean(
      process.env.SUPABASE_SERVICE_ROLE_KEY
    ),

    FX_ADMIN_EMAIL: Boolean(
      process.env.FX_ADMIN_EMAIL
    ),

    MONNIFY_API_KEY: Boolean(
      process.env.MONNIFY_API_KEY
    ),

    MONNIFY_SECRET_KEY: Boolean(
      process.env.MONNIFY_SECRET_KEY
    ),

    MONNIFY_CONTRACT_CODE: Boolean(
      process.env.MONNIFY_CONTRACT_CODE
    )
  };

  const missing = Object.entries(checks)
    .filter(([name, available]) => {
      return !available;
    })
    .map(([name]) => name);

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let supabaseConnection = {
    tested: false,
    success: false,
    message: "Supabase connection not tested."
  };

  if (supabaseUrl && serviceKey) {
    try {
      const response = await fetch(
        `${supabaseUrl.replace(/\/+$/, "")}/auth/v1/admin/users?page=1&per_page=1`,
        {
          method: "GET",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`
          },
          signal: AbortSignal.timeout(10000)
        }
      );

      supabaseConnection = {
        tested: true,
        success: response.ok,
        status: response.status,
        message: response.ok
          ? "Supabase service-role authentication successful."
          : "Supabase rejected the service-role request."
      };

    } catch (error) {
      supabaseConnection = {
        tested: true,
        success: false,
        message: "Could not connect to Supabase.",
        error: error.name === "TimeoutError"
          ? "Connection timed out."
          : error.message
      };
    }
  }

  return res.status(200).json({
    success: true,

    project: "JIBAD",

    service: "Backend Diagnostic",

    status: missing.length === 0
      ? "Environment variables detected"
      : "Configuration incomplete",

    deployment: {
      environment: process.env.VERCEL_ENV || "Unknown",
      region: process.env.VERCEL_REGION || "Unknown",
      nodeVersion: process.version,
      deploymentId: process.env.VERCEL_DEPLOYMENT_ID || "Unknown",
      gitCommit: process.env.VERCEL_GIT_COMMIT_SHA || "Unknown"
    },

    environment_variables: checks,

    missing_variables: missing,

    supabase_connection: supabaseConnection
  });
}
