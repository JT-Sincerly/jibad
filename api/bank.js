import crypto from "crypto";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const MONNIFY_KEY = process.env.MONNIFY_API_KEY;
const MONNIFY_SECRET = process.env.MONNIFY_SECRET_KEY;
const MONNIFY_CONTRACT = process.env.MONNIFY_CONTRACT_CODE;

const MONNIFY_BASE = "https://sandbox.monnify.com";

function response(res, status, data) {
    return res.status(status).json(data);
}

async function supabaseRequest(path, options = {}) {
    const result = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
        ...options,
        headers: {
            apikey: SUPABASE_KEY,
            Authorization: `Bearer ${SUPABASE_KEY}`,
            "Content-Type": "application/json",
            Prefer: "return=representation",
            ...options.headers
        }
    });

    const text = await result.text();

    let data;

    try {
        data = text ? JSON.parse(text) : null;
    } catch {
        data = text;
    }

    if (!result.ok) {
        throw new Error(
            typeof data === "string"
                ? data
                : data?.message || "Supabase request failed"
        );
    }

    return data;
}

async function getMonnifyToken() {
    const credentials = Buffer.from(
        `${MONNIFY_KEY}:${MONNIFY_SECRET}`
    ).toString("base64");

    const result = await fetch(
        `${MONNIFY_BASE}/api/v1/auth/login`,
        {
            method: "POST",
            headers: {
                Authorization: `Basic ${credentials}`
            }
        }
    );

    const data = await result.json();

    if (!result.ok || !data.responseBody?.accessToken) {
        throw new Error("Could not authenticate with Monnify.");
    }

    return data.responseBody.accessToken;
}

export default async function handler(req, res) {

    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");

    if (req.method !== "POST") {
        return response(res, 405, {
            success: false,
            message: "Method not allowed."
        });
    }

    if (
        !SUPABASE_URL ||
        !SUPABASE_KEY ||
        !MONNIFY_KEY ||
        !MONNIFY_SECRET ||
        !MONNIFY_CONTRACT
    ) {
        return response(res, 500, {
            success: false,
            message: "Required environment variables are missing."
        });
    }

    if (
        !SUPABASE_URL.startsWith("https://") ||
        !MONNIFY_BASE.includes("sandbox")
    ) {
        return response(res, 500, {
            success: false,
            message: "Invalid sandbox configuration."
        });
    }

    try {

        // 1. Authenticate the JIBAD user.

        const authHeader = req.headers.authorization || "";

        if (!authHeader.startsWith("Bearer ")) {
            return response(res, 401, {
                success: false,
                message: "Please sign in to JIBAD."
            });
        }

        const userToken = authHeader.substring(7);

        const authResult = await fetch(
            `${SUPABASE_URL}/auth/v1/user`,
            {
                headers: {
                    apikey: process.env.SUPABASE_PUBLISHABLE_KEY,
                    Authorization: `Bearer ${userToken}`
                }
            }
        );

        if (!authResult.ok) {
            return response(res, 401, {
                success: false,
                message: "Your login session is invalid."
            });
        }

        const user = await authResult.json();

        // 2. Load the user's JIBAD profile.

        const profiles = await supabaseRequest(
            `profiles?id=eq.${encodeURIComponent(user.id)}&select=id,full_name,username,jibad_id&limit=1`
        );

        if (!profiles.length || !profiles[0].full_name) {
            return response(res, 400, {
                success: false,
                message: "Complete your JIBAD profile first."
            });
        }

        const profile = profiles[0];

        // 3. Check for an existing virtual account.

        const existing = await supabaseRequest(
            `jibad_bank_accounts?user_id=eq.${user.id}&provider=eq.monnify&select=*&limit=1`
        );

        if (existing.length && existing[0].account_number) {
            return response(res, 200, {
                success: true,
                existing: true,
                account: existing[0]
            });
        }

        // 4. Validate customer identification.

        const { identificationType, identificationNumber } =
            req.body || {};

        if (!["BVN", "NIN"].includes(identificationType)) {
            return response(res, 400, {
                success: false,
                message: "Select BVN or NIN."
            });
        }

        const cleanNumber = String(
            identificationNumber || ""
        ).replace(/\s/g, "");

        if (!/^\d{11}$/.test(cleanNumber)) {
            return response(res, 400, {
                success: false,
                message: "Enter a valid 11-digit BVN or NIN."
            });
        }

        const email = user.email;

        if (!email) {
            return response(res, 400, {
                success: false,
                message: "Your JIBAD account needs a verified email."
            });
        }

        // 5. Authenticate with Monnify.

        const token = await getMonnifyToken();

        // 6. Generate a unique account reference.

        const accountReference =
            "JIBAD_" +
            crypto.randomUUID().replace(/-/g, "");

        // 7. Create the reserved account.

        const accountPayload = {
            accountReference,
            accountName: profile.full_name,
            customerName: profile.full_name,
            customerEmail: email,
            currencyCode: "NGN",
            contractCode: MONNIFY_CONTRACT,
            getAllAvailableBanks: true
        };

        if (identificationType === "BVN") {
            accountPayload.bvn = cleanNumber;
        } else {
            accountPayload.nin = cleanNumber;
        }

        const monnifyResult = await fetch(
            `${MONNIFY_BASE}/api/v2/bank-transfer/reserved-accounts`,
            {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(accountPayload)
            }
        );

        const monnifyData = await monnifyResult.json();

        if (
            !monnifyResult.ok ||
            monnifyData.requestSuccessful !== true ||
            !monnifyData.responseBody?.accounts?.length
        ) {
            return response(res, 502, {
                success: false,
                message:
                    monnifyData.responseMessage ||
                    "Monnify could not create your account."
            });
        }

        const reserved = monnifyData.responseBody;
        const bankAccount = reserved.accounts[0];

        // 8. Save the account in JIBAD.

        const saved = await supabaseRequest(
            "jibad_bank_accounts",
            {
                method: "POST",
                body: JSON.stringify({
                    user_id: user.id,
                    provider: "monnify",
                    account_number: bankAccount.accountNumber,
                    account_name: bankAccount.accountName,
                    bank_name: bankAccount.bankName,
                    bank_code: bankAccount.bankCode || null,
                    reservation_reference:
                        reserved.reservationReference,
                    currency: "NGN",
                    status: "active"
                })
            }
        );

        if (!saved || !saved.length) {
            throw new Error("Could not save the virtual account.");
        }

        return response(res, 200, {
            success: true,
            existing: false,
            message: "JIBAD virtual account created successfully.",
            account: saved[0]
        });

    } catch (error) {

        console.error("JIBAD BANK ERROR:", error.message);

        return response(res, 500, {
            success: false,
            message: "Unable to process your bank account request."
        });
    }
}
