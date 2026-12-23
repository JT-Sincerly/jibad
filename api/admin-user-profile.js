export default async function handler(req, res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");

    if (req.method === "OPTIONS") {
        return res.status(200).end();
    }

    if (req.method !== "GET") {
        return res.status(405).json({
            success: false,
            error: "Method not allowed"
        });
    }

    const SUPABASE_URL = process.env.SUPABASE_URL;
    const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY;
    const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const ADMIN_EMAIL = process.env.FX_ADMIN_EMAIL;

    if (!SUPABASE_URL || !SUPABASE_KEY || !SERVICE_KEY || !ADMIN_EMAIL) {
        return res.status(500).json({
            success: false,
            error: "Server configuration is incomplete"
        });
    }

    try {
        const authorization = req.headers.authorization;

        if (!authorization || !authorization.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                error: "Authentication required"
            });
        }

        const token = authorization.substring(7);

        const authResponse = await fetch(
            `${SUPABASE_URL}/auth/v1/user`,
            {
                headers: {
                    apikey: SUPABASE_KEY,
                    Authorization: `Bearer ${token}`
                }
            }
        );

        if (!authResponse.ok) {
            return res.status(401).json({
                success: false,
                error: "Invalid or expired administrator session"
            });
        }

        const authenticatedUser = await authResponse.json();

        if (
            !authenticatedUser.email ||
            authenticatedUser.email.toLowerCase() !== ADMIN_EMAIL.toLowerCase()
        ) {
            return res.status(403).json({
                success: false,
                error: "Administrator access denied"
            });
        }

        const userId = req.query.user_id;

        const uuidPattern =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

        if (!userId || !uuidPattern.test(userId)) {
            return res.status(400).json({
                success: false,
                error: "A valid user ID is required"
            });
        }

        const headers = {
            apikey: SERVICE_KEY,
            Authorization: `Bearer ${SERVICE_KEY}`,
            "Content-Type": "application/json"
        };

        // PROFILE
        const profileResponse = await fetch(
            `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=id,jibad_id,full_name,username,avatar_url,account_status,created_at,country_code`,
            { headers }
        );

        if (!profileResponse.ok) {
            const details = await profileResponse.text();

            console.error("PROFILE QUERY FAILED:", details);

            return res.status(500).json({
                success: false,
                error: "Profile database query failed",
                details: details
            });
        }

        const profiles = await profileResponse.json();

        // WALLETS
        const walletsResponse = await fetch(
            `${SUPABASE_URL}/rest/v1/wallet_accounts?user_id=eq.${encodeURIComponent(userId)}&select=id,user_id,currency,balance,status,created_at,country_code,is_default&order=created_at.desc`,
            { headers }
        );

        if (!walletsResponse.ok) {
            const details = await walletsResponse.text();

            console.error("WALLET QUERY FAILED:", details);

            return res.status(500).json({
                success: false,
                error: "Wallet database query failed",
                details: details
            });
        }

        const wallets = await walletsResponse.json();

        // TRANSACTIONS
        const transactionsResponse = await fetch(
            `${SUPABASE_URL}/rest/v1/wallet_transactions?user_id=eq.${encodeURIComponent(userId)}&select=id,wallet_id,user_id,transaction_type,amount,currency,status,reference,description,created_at,sender_jibad_id,sender_name,recipient_jibad_id,recipient_name&order=created_at.desc&limit=100`,
            { headers }
        );

        if (!transactionsResponse.ok) {
            const details = await transactionsResponse.text();

            console.error("TRANSACTION QUERY FAILED:", details);

            return res.status(500).json({
                success: false,
                error: "Transaction database query failed",
                details: details
            });
        }

        const transactions = await transactionsResponse.json();

        return res.status(200).json({
            success: true,
            profile: profiles[0] || null,
            wallets: wallets,
            transactions: transactions,
            summary: {
                wallet_count: wallets.length,
                transaction_count: transactions.length,
                transaction_limit: 100
            }
        });

    } catch (error) {
        console.error("ADMIN PROFILE ERROR:", error);

        return res.status(500).json({
            success: false,
            error: "Server error",
            details: error.message
        });
    }
}
