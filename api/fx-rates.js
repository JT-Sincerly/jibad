const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const FX_SECRET = process.env.FX_SYNC_SECRET;

const CURRENCIES = ["NGN", "USD", "GHS", "CNY", "GBP"];

module.exports = async function handler(req, res) {
  try {
    if (req.method !== "POST") {
      return res.status(405).json({
        success: false,
        message: "POST method required"
      });
    }

    if (!FX_SECRET || req.headers.authorization !== `Bearer ${FX_SECRET}`) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized"
      });
    }

    if (!SUPABASE_URL || !SERVICE_KEY) {
      return res.status(500).json({
        success: false,
        message: "Missing Supabase environment variables"
      });
    }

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
          "apikey": SERVICE_KEY,
          "Authorization": `Bearer ${SERVICE_KEY}`,
          "Prefer": "resolution=merge-duplicates,return=minimal"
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
