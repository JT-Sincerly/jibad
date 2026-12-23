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

    if (!SUPABASE_URL || !SUPABASE_KEY || !SERVICE_KEY || !ADMIN_EMAIL) {
      return res.status(500).json({
        success: false,
        message: "Server configuration is incomplete."
      });
    }

    const authHeader = req.headers.authorization || "";
    const accessToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : "";

    if (!accessToken) {
      return res.status(401).json({
        success: false,
        message: "JIBAD login required."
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
        message: "Invalid or expired JIBAD session."
      });
    }

    const user = await authResponse.json();

    if (!user.email || user.email.toLowerCase() !== ADMIN_EMAIL) {
      return res.status(403).json({
        success: false,
        message: "Administrator access required."
      });
    }

    const { action, base_currency, quote_currency, rate } = req.body || {};

    if (
      !CURRENCIES.includes(base_currency) ||
      !CURRENCIES.includes(quote_currency) ||
      base_currency === quote_currency
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid currency pair."
      });
    }

    const pairQuery =
      `${SUPABASE_URL}/rest/v1/currency_rates` +
      `?base_currency=eq.${encodeURIComponent(base_currency)}` +
      `&quote_currency=eq.${encodeURIComponent(quote_currency)}`;

    if (action === "set_manual") {
      const numericRate = Number(rate);

      if (!Number.isFinite(numericRate) || numericRate <= 0) {
        return res.status(400).json({
          success: false,
          message: "Enter a valid exchange rate greater than zero."
        });
      }

      const saveResponse = await fetch(pairQuery, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`,
          Prefer: "return=representation"
        },
        body: JSON.stringify({
          rate: numericRate,
          is_manual: true,
          source: "JIBAD Admin Manual Rate",
          updated_at: new Date().toISOString()
        })
      });

      if (!saveResponse.ok) {
        const error = await saveResponse.text();
        throw new Error(`Database error: ${error}`);
      }

      const savedRows = await saveResponse.json();

      if (!savedRows || savedRows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Currency pair not found in database."
        });
      }

      return res.status(200).json({
        success: true,
        message: `${base_currency} to ${quote_currency} manual rate saved successfully.`,
        rate: numericRate,
        manual: true
      });
    }

    if (action === "restore_automatic") {
      const restoreResponse = await fetch(pairQuery, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`,
          Prefer: "return=representation"
        },
        body: JSON.stringify({
          is_manual: false,
          source: "ExchangeRate-API Open Access",
          updated_at: new Date().toISOString()
        })
      });

      if (!restoreResponse.ok) {
        const error = await restoreResponse.text();
        throw new Error(`Database error: ${error}`);
      }

      const restoredRows = await restoreResponse.json();

      if (!restoredRows || restoredRows.length === 0) {
        return res.status(404).json({
          success: false,
          message: "Currency pair not found in database."
        });
      }

      return res.status(200).json({
        success: true,
        message: `${base_currency} to ${quote_currency} restored to automatic mode.`,
        manual: false
      });
    }

    return res.status(400).json({
      success: false,
      message: "Invalid action. Use set_manual or restore_automatic."
    });

  } catch (error) {
    console.error("JIBAD MANUAL FX ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Manual exchange-rate operation failed.",
      error: error.message
    });
  }
};
