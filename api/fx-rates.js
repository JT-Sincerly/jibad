const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ADMIN_EMAIL = (process.env.FX_ADMIN_EMAIL || "").toLowerCase();

const CURRENCIES = ["NGN", "USD", "GHS", "CNY", "GBP"];

module.exports = async function handler(req, res) {
  try {
    if (req.method !== "POST") {
      return res.status(405).json({
        success: false,
        message: "POST method required"
      });
    }

    const missing = [];

if (!SUPABASE_URL) missing.push("SUPABASE_URL");
if (!SUPABASE_KEY) missing.push("SUPABASE_PUBLISHABLE_KEY");
if (!SERVICE_KEY) missing.push("SUPABASE_SERVICE_ROLE_KEY");
if (!ADMIN_EMAIL) missing.push("FX_ADMIN_EMAIL");

if (missing.length > 0) {
  return res.status(500).json({
    success: false,
    message: "Missing environment variables",
    missing: missing
  });
}

    const authHeader = req.headers.authorization || "";
    const accessToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : "";

    if (!accessToken) {
      return res.status(401).json({
        success: false,
        message: "JIBAD login required"
      });
    }

    // Verify the user's access token directly with Supabase Auth.
    const authResponse = await fetch(
      `${SUPABASE_URL}/auth/v1/user`,
      {
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${accessToken}`
        }
      }
    );

    if (!authResponse.ok) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired JIBAD session"
      });
    }

    const user = await authResponse.json();

    if (
      !user.email ||
      user.email.toLowerCase() !== ADMIN_EMAIL
    ) {
      return res.status(403).json({
        success: false,
        message: "Administrator access required"
      });
    }

    // Fetch USD-based exchange rates.
    const response = await fetch(
      "https://open.er-api.com/v6/latest/USD"
    );

    if (!response.ok) {
  const missing = result.missing || [];

  if (missing.length > 0) {
    throw new Error(
      "Missing variables: " + missing.join(", ")
    );
  }

  throw new Error(result.message || "Update failed");
}

    const data = await response.json();

    if (
      data.result !== "success" ||
      data.base_code !== "USD" ||
      !data.rates
    ) {
      throw new Error("Invalid exchange rate response");
    }

    const rows = [];

    for (const base of CURRENCIES) {
      for (const quote of CURRENCIES) {
        if (base === quote) continue;

        const baseRate = data.rates[base];
        const quoteRate = data.rates[quote];

        if (
          !Number.isFinite(baseRate) ||
          !Number.isFinite(quoteRate) ||
          baseRate <= 0 ||
          quoteRate <= 0
        ) {
          continue;
        }

        rows.push({
          base_currency: base,
          quote_currency: quote,
          rate: quoteRate / baseRate,
          source: "ExchangeRate-API Open Access",
          updated_at: new Date().toISOString()
        });
      }
    }

    if (rows.length !== 20) {
      throw new Error("Expected 20 valid currency pairs");
    }

    const saveResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/currency_rates?on_conflict=base_currency,quote_currency`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`,
          Prefer: "resolution=merge-duplicates,return=minimal"
        },
        body: JSON.stringify(rows)
      }
    );

    if (!saveResponse.ok) {
      const error = await saveResponse.text();
      throw new Error(`Supabase error: ${error}`);
    }

    return res.status(200).json({
      success: true,
      message: "JIBAD exchange rates updated",
      pairs_saved: rows.length,
      currencies: CURRENCIES,
      provider_last_update: data.time_last_update_utc,
      provider_next_update: data.time_next_update_utc
    });

  } catch (error) {
    console.error("JIBAD FX ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Exchange rate update failed",
      error: error.message
    });
  }
};
