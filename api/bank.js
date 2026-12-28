import crypto from "crypto";

const SUPABASE_URL = process.env.SUPABASE_URL;

const SUPABASE_SERVICE_ROLE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY;

const SUPABASE_PUBLISHABLE_KEY =
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY;

const MONNIFY_API_KEY = process.env.MONNIFY_API_KEY;
const MONNIFY_SECRET_KEY = process.env.MONNIFY_SECRET_KEY;
const MONNIFY_CONTRACT_CODE = process.env.MONNIFY_CONTRACT_CODE;

// MONNIFY LIVE MODE
const MONNIFY_BASE = "https://api.monnify.com";

function send(res, status, data) {
  return res.status(status).json(data);
}

async function supabaseRequest(path, options = {}) {
  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/${path}`,
    {
      ...options,
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        ...options.headers
      }
    }
  );

  const text = await response.text();

  let data;

  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!response.ok) {
    throw new Error(
      data?.message ||
      data?.hint ||
      data?.details ||
      "Supabase request failed."
    );
  }

  return data;
}

async function getMonnifyToken() {
  const credentials = Buffer.from(
    `${MONNIFY_API_KEY}:${MONNIFY_SECRET_KEY}`
  ).toString("base64");

  const response = await fetch(
    `${MONNIFY_BASE}/api/v1/auth/login`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${credentials}`,
        "Content-Type": "application/json"
      }
    }
  );

  const data = await response.json();

  if (!response.ok || !data.requestSuccessful) {
    console.error(
      "MONNIFY AUTH ERROR:",
      data.responseMessage || "Authentication failed."
    );

    throw new Error(
      data.responseMessage ||
      "Unable to authenticate with Monnify Live."
    );
  }

  return data.responseBody.accessToken;
}

export default async function handler(req, res) {

  if (req.method !== "POST") {
    return send(res, 405, {
      success: false,
      message: "Method not allowed."
    });
  }

  try {

    // CHECK BACKEND CONFIGURATION

    const missingVariables = [];

    if (!SUPABASE_URL) {
      missingVariables.push("SUPABASE_URL");
    }

    if (!SUPABASE_SERVICE_ROLE_KEY) {
      missingVariables.push("SUPABASE_SERVICE_ROLE_KEY");
    }

    if (!SUPABASE_PUBLISHABLE_KEY) {
      missingVariables.push(
        "SUPABASE_PUBLISHABLE_KEY or SUPABASE_ANON_KEY"
      );
    }

    if (!MONNIFY_API_KEY) {
      missingVariables.push("MONNIFY_API_KEY");
    }

    if (!MONNIFY_SECRET_KEY) {
      missingVariables.push("MONNIFY_SECRET_KEY");
    }

    if (!MONNIFY_CONTRACT_CODE) {
      missingVariables.push("MONNIFY_CONTRACT_CODE");
    }

    if (missingVariables.length > 0) {
      console.error(
        "MISSING BACKEND VARIABLES:",
        missingVariables
      );

      return send(res, 500, {
        success: false,
        message: "Missing backend configuration.",
        missing: missingVariables
      });
    }

    // AUTHENTICATE JIBAD USER

    const authorization =
      req.headers.authorization || "";

    if (!authorization.startsWith("Bearer ")) {
      return send(res, 401, {
        success: false,
        message: "Please log in to your JIBAD account."
      });
    }

    const userToken = authorization.substring(7);

    const authResponse = await fetch(
      `${SUPABASE_URL}/auth/v1/user`,
      {
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${userToken}`
        }
      }
    );

    if (!authResponse.ok) {
      return send(res, 401, {
        success: false,
        message: "Your login session is invalid or expired."
      });
    }

    const user = await authResponse.json();

    if (!user?.id) {
      return send(res, 401, {
        success: false,
        message: "Unable to identify your JIBAD account."
      });
    }

    // GET JIBAD PROFILE

    const profiles = await supabaseRequest(
      `profiles?id=eq.${encodeURIComponent(user.id)}&select=id,full_name,username,jibad_id`
    );

    const profile = profiles?.[0];

    if (!profile) {
      return send(res, 404, {
        success: false,
        message: "JIBAD profile not found."
      });
    }

    const customerName =
      profile.full_name ||
      profile.username ||
      user.user_metadata?.full_name ||
      "JIBAD Customer";

    const customerEmail = user.email;

    if (!customerEmail) {
      return send(res, 400, {
        success: false,
        message: "Your account needs a valid email address."
      });
    }

    // CHECK EXISTING VIRTUAL ACCOUNT

    const existingAccounts = await supabaseRequest(
      `jibad_bank_accounts?user_id=eq.${encodeURIComponent(user.id)}&provider=eq.monnify&select=id,account_number,account_name,bank_name,bank_code,currency,status&limit=1`
    );

    if (existingAccounts?.length) {

      const existing = existingAccounts[0];

      if (existing.account_number) {
        return send(res, 200, {
          success: true,
          existing: true,
          message: "Your JIBAD bank account already exists.",
          account: existing
        });
      }
    }

    // READ BVN OR NIN

    const body =
      typeof req.body === "string"
        ? JSON.parse(req.body)
        : req.body || {};

    const identificationType = String(
      body.identificationType || ""
    ).toUpperCase();

    const identificationNumber = String(
      body.identificationNumber || ""
    ).replace(/\s/g, "");

    if (!["BVN", "NIN"].includes(identificationType)) {
      return send(res, 400, {
        success: false,
        message: "Select BVN or NIN."
      });
    }

    if (!/^\d{11}$/.test(identificationNumber)) {
      return send(res, 400, {
        success: false,
        message: "BVN or NIN must contain exactly 11 digits."
      });
    }

    // GET MONNIFY LIVE TOKEN

    const accessToken = await getMonnifyToken();

    // GENERATE UNIQUE ACCOUNT REFERENCE

    const accountReference =
      "JIBAD_" + crypto.randomUUID().replace(/-/g, "");

    // CREATE ACCOUNT PAYLOAD

    const accountPayload = {
      accountReference,
      accountName: `JIBAD ${customerName}`.substring(0, 50),
      currencyCode: "NGN",
      contractCode: MONNIFY_CONTRACT_CODE,
      customerEmail,
      customerName,
      getAllAvailableBanks: true,
      [identificationType.toLowerCase()]:
        identificationNumber
    };

    // CREATE MONNIFY LIVE VIRTUAL ACCOUNT

    const monnifyResponse = await fetch(
      `${MONNIFY_BASE}/api/v2/bank-transfer/reserved-accounts`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(accountPayload)
      }
    );

    const monnifyData = await monnifyResponse.json();

    if (
      !monnifyResponse.ok ||
      !monnifyData.requestSuccessful
    ) {
      console.error(
        "MONNIFY ACCOUNT ERROR:",
        monnifyData.responseMessage
      );

      return send(res, 400, {
        success: false,
        message:
          monnifyData.responseMessage ||
          "Monnify could not create your live bank account."
      });
    }

    const result = monnifyData.responseBody;
    const bankAccount = result?.accounts?.[0];

    if (!bankAccount?.accountNumber) {
      throw new Error(
        "Monnify returned no bank account."
      );
    }

    // SAVE ACCOUNT TO SUPABASE

    const savedAccounts = await supabaseRequest(
      "jibad_bank_accounts",
      {
        method: "POST",
        headers: {
          Prefer: "return=representation"
        },
        body: JSON.stringify({
          user_id: user.id,
          provider: "monnify",
          account_number: bankAccount.accountNumber,
          account_name:
            bankAccount.accountName || customerName,
          bank_name: bankAccount.bankName,
          bank_code: bankAccount.bankCode || null,
          reservation_reference:
            result.reservationReference || accountReference,
          currency: "NGN",
          status: "active"
        })
      }
    );

    return send(res, 200, {
      success: true,
      message: "Your JIBAD live bank account has been created.",
      account: savedAccounts?.[0] || {
        account_number: bankAccount.accountNumber,
        account_name: bankAccount.accountName,
        bank_name: bankAccount.bankName,
        currency: "NGN",
        status: "active"
      }
    });

  } catch (error) {

    console.error(
      "JIBAD BANK API ERROR:",
      error.message
    );

    return send(res, 500, {
      success: false,
      message: error.message ||
        "Unable to create your bank account. Please try again."
    });
  }
}
