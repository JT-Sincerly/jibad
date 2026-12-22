export default async function handler(req, res) {
  res.setHeader("Content-Type", "application/json");

  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed"
    });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return res.status(500).json({
      success: false,
      message: "Supabase environment variables are missing.",
      urlConfigured: Boolean(supabaseUrl),
      keyConfigured: Boolean(supabaseKey)
    });
  }

  try {
    const response = await fetch(
      `${supabaseUrl}/auth/v1/health`,
      {
        method: "GET",
        headers: {
          apikey: supabaseKey
        }
      }
    );

    const result = await response.text();

    if (!response.ok) {
      return res.status(502).json({
        success: false,
        message: "Supabase responded, but the health check failed.",
        supabaseStatus: response.status
      });
    }

    return res.status(200).json({
      success: true,
      project: "JIBAD",
      service: "Supabase Connection",
      status: "Connected",
      urlConfigured: true,
      keyConfigured: true,
      message: "JIBAD successfully reached Supabase."
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Could not reach Supabase.",
      error: error.message
    });
  }
}
