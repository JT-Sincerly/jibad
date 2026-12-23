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
    return {
      success: false,
      status: 401,
      message: "Invalid or expired JIBAD session."
    };
  }

  const user = await authResponse.json();

  if (!user.email || user.email.toLowerCase() !== ADMIN_EMAIL) {
    return {
      success: false,
      status: 403,
      message: "Administrator access required."
    };
  }

  return {
    success: true,
    user
  };
}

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
    const error = await response.text();
    throw new Error(`Fee settings database error: ${error}`);
  }

  return await response.json();
}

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

  if (wallet) {
    if (
      network === "ethereum" ||
      network === "bsc" ||
      network === "core" ||
      network === "polygon" ||
      network === "arbitrum" ||
      network === "optimism" ||
      network === "base" ||
      network === "avalanche"
    ) {
      if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) {
        return {
          status: 400,
          data: {
            success: false,
            message: "Enter a valid EVM revenue wallet address."
          }
        };
      }
    }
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
    const error = await response.text();
    throw new Error(`Fee update database error: ${error}`);
  }

  const rows = await response.json();

  if (!rows || rows.length === 0) {
    return {
      status: 404,
      data: {
        success: false,
        message: `Fee setting ${feeKey} was not found. Check that its database row exists.`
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

export default async function handler(req, res) {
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

    // Verify the administrator's Supabase session.
    const auth = await authenticateAdmin(req);

    if (!auth.success) {
      return res.status(auth.status).json({
        success: false,
        message: auth.message
      });
    }

    const body = req.body || {};
    const { action } = body;

    // ==========================================
    // REVENUE & FEES: LOAD SETTINGS
    // ==========================================

    if (action === "get_fee_settings") {
      const settings = await getFeeSettings();

      return res.status(200).json({
        success: true,
        message: "JIBAD fee settings loaded successfully.",
        settings
      });
    }

    // ==========================================
    // REVENUE & FEES: UPDATE SETTINGS
    // ==========================================

    if (action === "update_fee_setting") {
      const result = await updateFeeSetting(body);

      return res.status(result.status).json(result.data);
    }

    // ==========================================
    // EXISTING FX MANAGEMENT
    // ==========================================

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

    // ==========================================
    // SET MANUAL FX RATE
    // ==========================================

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

    // ==========================================
    // RESTORE AUTOMATIC FX RATE
    // ==========================================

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
