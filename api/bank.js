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

const FX_ADMIN_EMAIL = (
  process.env.FX_ADMIN_EMAIL ||
  "jibadecosystem@gmail.com"
).toLowerCase();

const MONNIFY_BASE = "https://api.monnify.com";
const RECEIPT_BUCKET = "jibad-deposit-receipts";

function send(res, status, data) {
  return res.status(status).json(data);
}

function getBody(req) {
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }

  return req.body || {};
}

function clean(value, max = 200) {
  return String(value || "").trim().slice(0, max);
}

function validUUID(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(value || "")
  );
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

async function storageRequest(path, options = {}) {
  const response = await fetch(
    `${SUPABASE_URL}/storage/v1/${path}`,
    {
      ...options,
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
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
      data?.error ||
      data?.statusCode ||
      "Storage request failed."
    );
  }

  return data;
}

async function authenticateUser(req) {
  const authorization = req.headers.authorization || "";

  if (!authorization.startsWith("Bearer ")) {
    throw Object.assign(
      new Error("Please log in to your JIBAD account."),
      { status: 401 }
    );
  }

  const token = authorization.substring(7);

  const response = await fetch(
    `${SUPABASE_URL}/auth/v1/user`,
    {
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${token}`
      }
    }
  );

  if (!response.ok) {
    throw Object.assign(
      new Error("Your login session is invalid or expired."),
      { status: 401 }
    );
  }

  const user = await response.json();

  if (!user?.id) {
    throw Object.assign(
      new Error("Unable to identify your JIBAD account."),
      { status: 401 }
    );
  }

  return user;
}

function requireAdmin(user) {
  if (
    !user.email ||
    user.email.toLowerCase() !== FX_ADMIN_EMAIL
  ) {
    throw Object.assign(
      new Error("Administrator permission required."),
      { status: 403 }
    );
  }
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
    throw new Error(
      data.responseMessage ||
      "Unable to authenticate with Monnify Live."
    );
  }

  return data.responseBody.accessToken;
}

// ======================================
// MONNIFY VIRTUAL ACCOUNT
// ======================================

async function createMonnifyAccount(user, body, res) {
  const missing = [];

  if (!MONNIFY_API_KEY) missing.push("MONNIFY_API_KEY");
  if (!MONNIFY_SECRET_KEY) missing.push("MONNIFY_SECRET_KEY");
  if (!MONNIFY_CONTRACT_CODE) {
    missing.push("MONNIFY_CONTRACT_CODE");
  }

  if (missing.length) {
    return send(res, 500, {
      success: false,
      message: "Monnify configuration is incomplete.",
      missing
    });
  }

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

  const identificationType = clean(
    body.identificationType,
    10
  ).toUpperCase();

  const identificationNumber = clean(
    body.identificationNumber,
    20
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

  const accessToken = await getMonnifyToken();

  const accountReference =
    "JIBAD_" + crypto.randomUUID().replace(/-/g, "");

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
    throw new Error("Monnify returned no bank account.");
  }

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
}

// ======================================
// GET GLOBAL MANUAL BANK SETTINGS
// ======================================

async function getManualSettings(res) {
  const rows = await supabaseRequest(
    "jibad_bank_settings?id=eq.1&select=id,bank_name,account_name,account_number,instructions,is_active,updated_at&limit=1"
  );

  return send(res, 200, {
    success: true,
    settings: rows?.[0] || null
  });
}

// ======================================
// ADMIN SAVE MANUAL BANK SETTINGS
// ======================================

async function saveManualSettings(user, body, res) {
  requireAdmin(user);

  const bankName = clean(body.bank_name, 100);
  const accountName = clean(body.account_name, 150);
  const accountNumber = clean(body.account_number, 30);
  const instructions = clean(body.instructions, 1500);

  if (!bankName || !accountName || !accountNumber) {
    return send(res, 400, {
      success: false,
      message:
        "Bank name, account name and account number are required."
    });
  }

  if (!/^\d{10}$/.test(accountNumber)) {
    return send(res, 400, {
      success: false,
      message: "Enter a valid 10-digit Nigerian account number."
    });
  }

  const rows = await supabaseRequest(
    "jibad_bank_settings?id=eq.1",
    {
      method: "PATCH",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        bank_name: bankName,
        account_name: accountName,
        account_number: accountNumber,
        instructions,
        is_active: body.is_active !== false,
        updated_at: new Date().toISOString()
      })
    }
  );

  return send(res, 200, {
    success: true,
    message: "Manual receiving bank details updated.",
    settings: rows?.[0] || null
  });
}

// ======================================
// CREATE PRIVATE RECEIPT UPLOAD URL
// ======================================

async function createReceiptUpload(user, body, res) {
  const fileName = clean(body.file_name, 180);
  const mimeType = clean(body.mime_type, 100).toLowerCase();

  const allowedTypes = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf"
  ];

  if (!allowedTypes.includes(mimeType)) {
    return send(res, 400, {
      success: false,
      message: "Upload a JPG, PNG, WEBP or PDF receipt."
    });
  }

  const extensionMap = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "application/pdf": "pdf"
  };

  const extension = extensionMap[mimeType];

  if (
    !fileName ||
    !new RegExp(`\\.${extension}$`, "i").test(fileName)
  ) {
    return send(res, 400, {
      success: false,
      message: "The receipt filename does not match its file type."
    });
  }

  const fileId = crypto.randomUUID();
  const path = `${user.id}/${fileId}.${extension}`;

  const result = await storageRequest(
    `object/upload/sign/${RECEIPT_BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        upsert: false
      })
    }
  );

  if (!result?.token) {
    throw new Error(
      "Supabase did not return a receipt upload token."
    );
  }

  return send(res, 200, {
    success: true,
    path,
    token: result.token,
    bucket: RECEIPT_BUCKET
  });
}

// ======================================
// SUBMIT MANUAL BANK DEPOSIT
// ======================================

async function submitManualDeposit(user, body, res) {
  const amount = Number(body.amount);

  const senderName = clean(
    body.sender_account_name,
    150
  );

  const transferReference = clean(
    body.sender_transfer_reference,
    150
  );

  const receiptPath = clean(body.receipt_path, 300);
  const mimeType = clean(
    body.receipt_mime_type,
    100
  ).toLowerCase();

  if (
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > 1000000000
  ) {
    return send(res, 400, {
      success: false,
      message: "Enter a valid deposit amount."
    });
  }

  if (!senderName) {
    return send(res, 400, {
      success: false,
      message: "Enter the sender's bank account name."
    });
  }

  if (!receiptPath.startsWith(`${user.id}/`)) {
    return send(res, 403, {
      success: false,
      message: "Invalid receipt ownership."
    });
  }

  const allowedTypes = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf"
  ];

  if (!allowedTypes.includes(mimeType)) {
    return send(res, 400, {
      success: false,
      message: "Invalid receipt file type."
    });
  }

  const settings = await supabaseRequest(
    "jibad_bank_settings?id=eq.1&select=is_active&limit=1"
  );

  if (!settings?.[0]?.is_active) {
    return send(res, 400, {
      success: false,
      message: "Manual bank deposits are currently unavailable."
    });
  }

  const slash = receiptPath.lastIndexOf("/");
  const prefix = receiptPath.substring(0, slash);
  const fileName = receiptPath.substring(slash + 1);

  const storedFiles = await storageRequest(
    `object/list/${RECEIPT_BUCKET}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prefix,
        search: fileName,
        limit: 100,
        offset: 0
      })
    }
  );

  const receiptExists =
    Array.isArray(storedFiles) &&
    storedFiles.some(file => file.name === fileName);

  if (!receiptExists) {
    return send(res, 400, {
      success: false,
      message: "Receipt upload not found. Please upload it again."
    });
  }

  const depositId = crypto.randomUUID();

  const transactionReference =
    `JIBAD-MANUAL-${depositId}`;

  const deposits = await supabaseRequest(
    "jibad_bank_deposits",
    {
      method: "POST",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify({
        user_id: user.id,
        provider: "manual",
        transaction_reference: transactionReference,
        amount,
        currency: "NGN",
        status: "pending",
        payment_method: "bank_transfer",
        sender_account_name: senderName,
        sender_transfer_reference:
          transferReference || null,
        receipt_path: receiptPath,
        receipt_mime_type: mimeType,
        metadata: {
          source: "jibad_manual_bank_deposit"
        }
      })
    }
  );

  return send(res, 200, {
    success: true,
    message:
      "Your deposit has been submitted for verification.",
    deposit: deposits?.[0] || {
      id: depositId,
      amount,
      currency: "NGN",
      status: "pending"
    }
  });
}

// ======================================
// ADMIN LIST MANUAL DEPOSITS
// ======================================

async function listManualDeposits(user, res) {
  requireAdmin(user);

  const deposits = await supabaseRequest(
    "jibad_bank_deposits?provider=eq.manual&select=id,user_id,transaction_reference,amount,currency,status,payment_method,created_at,sender_account_name,sender_transfer_reference,receipt_path,receipt_mime_type,rejection_reason,reviewed_at&order=created_at.desc&limit=100"
  );

  const userIds = [
    ...new Set(
      (deposits || []).map(item => item.user_id).filter(Boolean)
    )
  ];

  let profiles = [];

  if (userIds.length) {
    const ids = userIds.map(encodeURIComponent).join(",");

    profiles = await supabaseRequest(
      `profiles?id=in.(${ids})&select=id,full_name,username,jibad_id`
    );
  }

  const profileMap = {};

  for (const profile of profiles || []) {
    profileMap[profile.id] = profile;
  }

  const output = [];

  for (const deposit of deposits || []) {
    let receiptUrl = null;

    if (deposit.receipt_path) {
      try {
        const signed = await storageRequest(
          `object/sign/${RECEIPT_BUCKET}/${deposit.receipt_path.split("/").map(encodeURIComponent).join("/")}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              expiresIn: 300
            })
          }
        );

        if (signed?.signedURL) {
          receiptUrl = signed.signedURL.startsWith("http")
            ? signed.signedURL
            : `${SUPABASE_URL}/storage/v1${signed.signedURL}`;
        }
      } catch (error) {
        console.error(
          "Receipt signing failed:",
          deposit.id,
          error.message
        );
      }
    }

    output.push({
      ...deposit,
      profile: profileMap[deposit.user_id] || null,
      receipt_url: receiptUrl
    });
  }

  return send(res, 200, {
    success: true,
    deposits: output
  });
}

// ======================================
// ADMIN APPROVE OR REJECT DEPOSIT
// ======================================

async function reviewManualDeposit(user, body, res) {
  requireAdmin(user);

  const depositId = clean(body.deposit_id, 50);

  // IMPORTANT:
  // body.action identifies the API endpoint.
  // body.review_action identifies approve or reject.
  const reviewAction = clean(
    body.review_action,
    20
  ).toLowerCase();

  const rejectionReason = clean(
    body.rejection_reason,
    500
  );

  if (!validUUID(depositId)) {
    return send(res, 400, {
      success: false,
      message: "Invalid deposit ID."
    });
  }

  if (!["approve", "reject"].includes(reviewAction)) {
    return send(res, 400, {
      success: false,
      message: "Select approve or reject."
    });
  }

  if (reviewAction === "reject" && !rejectionReason) {
    return send(res, 400, {
      success: false,
      message: "Provide a reason for rejecting this deposit."
    });
  }

  const result = await supabaseRequest(
    "rpc/jibad_review_manual_deposit_v1",
    {
      method: "POST",
      body: JSON.stringify({
        p_deposit_id: depositId,
        p_admin_id: user.id,
        p_action: reviewAction,
        p_rejection_reason:
          reviewAction === "reject" ? rejectionReason : null
      })
    }
  );

  return send(res, 200, {
    success: true,
    message:
      reviewAction === "approve"
        ? "Deposit approved and wallet credit processed."
        : "Deposit rejected.",
    result
  });
}

// ======================================
// MAIN API HANDLER
// ======================================

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.setHeader("Allow", "GET, POST, OPTIONS");
    return res.status(204).end();
  }

  if (!["GET", "POST"].includes(req.method)) {
    res.setHeader("Allow", "GET, POST, OPTIONS");

    return send(res, 405, {
      success: false,
      message: "Method not allowed."
    });
  }

  if (
    !SUPABASE_URL ||
    !SUPABASE_SERVICE_ROLE_KEY ||
    !SUPABASE_PUBLISHABLE_KEY
  ) {
    return send(res, 500, {
      success: false,
      message: "Supabase backend configuration is incomplete."
    });
  }

  try {
    const user = await authenticateUser(req);
    const body = getBody(req);

    const action = clean(
      body.action ||
      req.query?.action ||
      "create_account",
      50
    ).toLowerCase();

    switch (action) {
      case "create_account":
        if (req.method !== "POST") {
          return send(res, 405, {
            success: false,
            message: "POST required."
          });
        }

        return await createMonnifyAccount(user, body, res);

      case "get_settings":
        return await getManualSettings(res);

      case "save_settings":
        if (req.method !== "POST") {
          return send(res, 405, {
            success: false,
            message: "POST required."
          });
        }

        return await saveManualSettings(user, body, res);

      case "create_upload":
        if (req.method !== "POST") {
          return send(res, 405, {
            success: false,
            message: "POST required."
          });
        }

        return await createReceiptUpload(user, body, res);

      case "submit_deposit":
        if (req.method !== "POST") {
          return send(res, 405, {
            success: false,
            message: "POST required."
          });
        }

        return await submitManualDeposit(user, body, res);

      case "list_deposits":
        return await listManualDeposits(user, res);

      case "review_deposit":
        if (req.method !== "POST") {
          return send(res, 405, {
            success: false,
            message: "POST required."
          });
        }

        return await reviewManualDeposit(user, body, res);

      default:
        return send(res, 400, {
          success: false,
          message: "Unknown bank API action."
        });
    }

  } catch (error) {
    console.error("JIBAD BANK API ERROR:", error);

    return send(
      res,
      error.status || 500,
      {
        success: false,
        message:
          error.message ||
          "Unable to process your bank request."
      }
    );
  }
}
