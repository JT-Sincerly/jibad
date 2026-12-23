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
        missing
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

    if (!user.email || user.email.toLowerCase() !== ADMIN_EMAIL) {
      return res.status(403).json({
        success: false,
        message: "Administrator access required"
      });
    }

    // Read existing manual-rate settings.
    const existingResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/currency_rates?select=base_currency,quote_currency,is_manual`,
      {
        headers: {
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`
        }
      }
    );

    if (!existingResponse.ok) {
      throw new Error(
        `Could not read existing rates: ${await existingResponse.text()}`
      );
    }

    const existingRows = await existingResponse.json();

    const manualPairs = new Set(
      existingRows
        .filter(row => row.is_manual === true)
        .map(row => `${row.base_currency}_${row.quote_currency}`)
    );

    // Fetch current automatic exchange rates.
    const response = await fetch(
      "https://open.er-api.com/v6/latest/USD"
    );

    if (!response.ok) {
      throw new Error("Exchange rate provider unavailable");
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
    let manualPairsPreserved = 0;

    for (const base of CURRENCIES) {
      for (const quote of CURRENCIES) {
        if (base === quote) continue;

        const pairKey = `${base}_${quote}`;

        if (manualPairs.has(pairKey)) {
          manualPairsPreserved++;
          continue;
        }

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
          is_manual: false,
          updated_at: new Date().toISOString()
        });
      }
    }

    if (rows.length === 0 && manualPairsPreserved === 0) {
      throw new Error("No valid exchange-rate pairs were generated.");
    }

    // Save automatic rates only. Manual rates remain untouched.
    if (rows.length > 0) {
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
        throw new Error(
          `Supabase save error: ${await saveResponse.text()}`
        );
      }
    }

    return res.status(200).json({
      success: true,
      message: "JIBAD exchange rates updated successfully.",
      automatic_pairs_updated: rows.length,
      manual_pairs_preserved: manualPairsPreserved,
      currencies: CURRENCIES,
      provider_last_update: data.time_last_update_utc,
      provider_next_update: data.time_next_update_utc
    });

  } catch (error) {
    console.error("JIBAD FX ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Exchange rate update failed.",
      error: error.message
    });
  }
};
