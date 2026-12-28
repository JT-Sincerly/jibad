const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ADMIN_EMAIL = (process.env.FX_ADMIN_EMAIL || "").toLowerCase();

const CURRENCIES = ["NGN", "USD", "GHS", "CNY", "GBP"];

const NETWORKS = [
  "ethereum",
  "bsc",
  "core",
  "polygon",
  "arbitrum",
  "optimism",
  "base",
  "avalanche"
];

const FEE_TYPES = ["swap", "bridge"];

async function authenticateAdmin(req) {
  const authHeader = req.headers.authorization || "";

  const accessToken = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7)
    : "";

  if (!accessToken) {
    return {
      success: false,
      status: 401,
      message: "JIBAD login required."
    };
  }

  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${accessToken}`
    }
  });

  if (!response.ok) {
    return {
      success: false,
      status: 401,
      message: "Invalid or expired JIBAD session."
    };
  }

  const user = await response.json();

  if (!user.email || user.email.toLowerCase() !== ADMIN_EMAIL) {
    return {
      success: false,
      status: 403,
      message: "Administrator access required."
    };
  }

  return { success: true, user };
}

// ==========================================
// LOAD FEE SETTINGS
// ==========================================

async function getFeeSettings() {
  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/jibad_fee_settings?select=*&order=fee_type.asc,network.asc`,
    {
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`
      }
    }
  );

  if (!response.ok) {
    throw new Error(
      `Fee settings database error: ${await response.text()}`
    );
  }

  return response.json();
}

// ==========================================
// UPDATE FEE SETTINGS
// ==========================================

async function updateFeeSetting(body) {
  const {
    fee_type,
    network,
    fee_bps,
    revenue_wallet,
    enabled
  } = body;

  if (!FEE_TYPES.includes(fee_type)) {
    return {
      status: 400,
      data: {
        success: false,
        message: "Invalid fee type."
      }
    };
  }

  if (!NETWORKS.includes(network)) {
    return {
      status: 400,
      data: {
        success: false,
        message: "Unsupported network."
      }
    };
  }

  const numericFee = Number(fee_bps);

  if (
    !Number.isInteger(numericFee) ||
    numericFee < 0 ||
    numericFee > 500
  ) {
    return {
      status: 400,
      data: {
        success: false,
        message: "Fee must be between 0 and 500 basis points (0%–5%)."
      }
    };
  }

  if (typeof enabled !== "boolean") {
    return {
      status: 400,
      data: {
        success: false,
        message: "A valid enabled setting is required."
      }
    };
  }

  const wallet = typeof revenue_wallet === "string"
    ? revenue_wallet.trim()
    : "";

  if (
    wallet &&
    !/^0x[a-fA-F0-9]{40}$/.test(wallet)
  ) {
    return {
      status: 400,
      data: {
        success: false,
        message: "Enter a valid EVM revenue wallet address."
      }
    };
  }

  const feeKey = `${fee_type}:${network}`;

  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/jibad_fee_settings?fee_key=eq.${encodeURIComponent(feeKey)}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        fee_bps: numericFee,
        revenue_wallet: wallet || null,
        enabled,
        updated_at: new Date().toISOString()
      })
    }
  );

  if (!response.ok) {
    throw new Error(
      `Fee update database error: ${await response.text()}`
    );
  }

  const rows = await response.json();

  if (!rows || rows.length === 0) {
    return {
      status: 404,
      data: {
        success: false,
        message: `Fee setting ${feeKey} was not found.`
      }
    };
  }

  return {
    status: 200,
    data: {
      success: true,
      message: `${fee_type.toUpperCase()} fee settings for ${network} updated successfully.`,
      setting: rows[0]
    }
  };
}

// ==========================================
// AUTOMATIC EXCHANGE RATE UPDATE
// ==========================================

async function updateAutomaticRates() {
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

  const response = await fetch(
    "https://open.er-api.com/v6/latest/USD"
  );

  if (!response.ok) {
    throw new Error("Exchange rate provider unavailable.");
  }

  const data = await response.json();

  if (
    data.result !== "success" ||
    data.base_code !== "USD" ||
    !data.rates
  ) {
    throw new Error("Invalid exchange rate response.");
  }

  const rows = [];
  let manualPairsPreserved = 0;

  const now = new Date().toISOString();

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
        updated_at: now
      });
    }
  }

  if (rows.length === 0 && manualPairsPreserved === 0) {
    throw new Error("No valid exchange-rate pairs were generated.");
  }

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

  return {
    success: true,
    message: "JIBAD exchange rates updated successfully.",
    automatic_pairs_updated: rows.length,
    manual_pairs_preserved: manualPairsPreserved,
    currencies: CURRENCIES,
    provider_last_update: data.time_last_update_utc,
    provider_next_update: data.time_next_update_utc
  };
}

// ==========================================
// MAIN API HANDLER
// ==========================================

export default async function handler(req, res) {
  try {
    if (req.method !== "POST") {
      return res.status(405).json({
        success: false,
        message: "POST method required."
      });
    }

    if (
      !SUPABASE_URL ||
      !SUPABASE_KEY ||
      !SERVICE_KEY ||
      !ADMIN_EMAIL
    ) {
      return res.status(500).json({
        success: false,
        message: "Server configuration is incomplete."
      });
    }

    const auth = await authenticateAdmin(req);

    if (!auth.success) {
      return res.status(auth.status).json({
        success: false,
        message: auth.message
      });
    }

    const body = typeof req.body === "string"
      ? JSON.parse(req.body)
      : req.body || {};

    const { action } = body;

    // AUTOMATIC FX UPDATE
    if (action === "update_automatic") {
      const result = await updateAutomaticRates();

      return res.status(200).json(result);
    }

    // LOAD FEE SETTINGS
    if (action === "get_fee_settings") {
      const settings = await getFeeSettings();

      return res.status(200).json({
        success: true,
        message: "JIBAD fee settings loaded successfully.",
        settings
      });
    }

    // UPDATE FEE SETTINGS
    if (action === "update_fee_setting") {
      const result = await updateFeeSetting(body);

      return res.status(result.status).json(result.data);
    }

    // MANUAL FX OPERATIONS
    const {
      base_currency,
      quote_currency,
      rate
    } = body;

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

    // SET MANUAL RATE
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
        throw new Error(
          `Database error: ${await saveResponse.text()}`
        );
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

    // RESTORE AUTOMATIC RATE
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
        throw new Error(
          `Database error: ${await restoreResponse.text()}`
        );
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
      message: "Invalid action."
    });

  } catch (error) {
    console.error("JIBAD ADMIN FX ERROR:", error);

    return res.status(500).json({
      success: false,
      message: "Administrator operation failed.",
      error: error.message
    });
  }
}
