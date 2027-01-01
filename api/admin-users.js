export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed."
    });
  }

  const SUPABASE_URL = process.env.SUPABASE_URL;
  const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
  const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const ADMIN_EMAIL = (process.env.FX_ADMIN_EMAIL || "").toLowerCase();

  const missingVariables = [];

  if (!SUPABASE_URL) missingVariables.push("SUPABASE_URL");
  if (!SUPABASE_KEY) missingVariables.push("SUPABASE_PUBLISHABLE_KEY");
  if (!SERVICE_KEY) missingVariables.push("SUPABASE_SERVICE_ROLE_KEY");
  if (!ADMIN_EMAIL) missingVariables.push("FX_ADMIN_EMAIL");

  if (missingVariables.length > 0) {
    return res.status(500).json({
      success: false,
      error: "Server configuration is incomplete.",
      missing_variables: missingVariables
    });
  }

  const authorization = req.headers.authorization || "";

  if (!authorization.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      error: "Authentication required."
    });
  }

  const token = authorization.slice(7);

  try {
    const authResponse = await fetch(
      SUPABASE_URL + "/auth/v1/user",
      {
        method: "GET",
        headers: {
          "apikey": SUPABASE_KEY,
          "Authorization": "Bearer " + token
        }
      }
    );

    if (!authResponse.ok) {
      return res.status(401).json({
        success: false,
        error: "Invalid or expired login session."
      });
    }

    const currentUser = await authResponse.json();

    if (
      !currentUser.email ||
      currentUser.email.toLowerCase() !== ADMIN_EMAIL
    ) {
      return res.status(403).json({
        success: false,
        error: "Administrator access denied."
      });
    }

    let users = [];
    let page = 1;
    const perPage = 100;

    while (true) {
      const response = await fetch(
        SUPABASE_URL +
        "/auth/v1/admin/users?page=" +
        page +
        "&per_page=" +
        perPage,
        {
          method: "GET",
          headers: {
            "apikey": SERVICE_KEY,
            "Authorization": "Bearer " + SERVICE_KEY
          }
        }
      );

      const result = await response.json();

      if (!response.ok) {
        console.error("Supabase Admin API error:", result);

        return res.status(502).json({
          success: false,
          error: "Could not retrieve registered users."
        });
      }

      const batch = result.users || [];

      users = users.concat(batch);

      if (batch.length < perPage) {
        break;
      }

      page++;

      if (page > 100) {
        break;
      }
    }

    const safeUsers = users.map(user => ({
      id: user.id,
      email: user.email || null,

      name:
        user.user_metadata?.full_name ||
        user.user_metadata?.name ||
        user.user_metadata?.display_name ||
        null,

      created_at: user.created_at || null,

      last_sign_in_at: user.last_sign_in_at || null,

      verified: Boolean(user.email_confirmed_at)
    }));

    return res.status(200).json({
      success: true,
      total: safeUsers.length,
      users: safeUsers
    });

  } catch (error) {
    console.error("JIBAD USER MANAGEMENT ERROR:", error);

    return res.status(500).json({
      success: false,
      error: "Unexpected server error while retrieving users."
    });
  }
}
