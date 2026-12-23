export default async function handler(req, res) {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

    if (req.method === "OPTIONS") {
        return res.status(200).end();
    }

    if (req.method !== "POST") {
        return res.status(405).json({
            success: false,
            message: "Method not allowed"
        });
    }

    const SUPABASE_URL = process.env.SUPABASE_URL;
    const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const ADMIN_EMAIL = process.env.FX_ADMIN_EMAIL;

    if (!SUPABASE_URL || !SERVICE_KEY || !ADMIN_EMAIL) {
        return res.status(500).json({
            success: false,
            message: "Server configuration is incomplete. Check Vercel environment variables."
        });
    }

    const authorization = req.headers.authorization;

    if (!authorization || !authorization.startsWith("Bearer ")) {
        return res.status(401).json({
            success: false,
            message: "Authentication required"
        });
    }

    const accessToken = authorization.substring(7);

    const headers = {
        "apikey": SERVICE_KEY,
        "Authorization": `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json"
    };

    try {
        // 1. Verify administrator session
        const authResponse = await fetch(
            `${SUPABASE_URL}/auth/v1/user`,
            {
                headers: {
                    "apikey": SERVICE_KEY,
                    "Authorization": `Bearer ${accessToken}`
                }
            }
        );

        if (!authResponse.ok) {
            return res.status(401).json({
                success: false,
                message: "Invalid administrator session"
            });
        }

        const admin = await authResponse.json();

        if (
            !admin.email ||
            admin.email.toLowerCase() !== ADMIN_EMAIL.trim().toLowerCase()
        ) {
            return res.status(403).json({
                success: false,
                message: "Administrator permission denied"
            });
        }

        // 2. Validate request
        const { user_id, action, reason } = req.body || {};

        const validUUID =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

        if (!user_id || !validUUID.test(user_id)) {
            return res.status(400).json({
                success: false,
                message: "A valid user ID is required"
            });
        }

        if (!["suspend", "reactivate"].includes(action)) {
            return res.status(400).json({
                success: false,
                message: "Invalid account action"
            });
        }

        if (user_id === admin.id && action === "suspend") {
            return res.status(403).json({
                success: false,
                message: "You cannot suspend your own administrator account"
            });
        }

        // 3. Read current profile
        const profileResponse = await fetch(
            `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(user_id)}&select=id,full_name,account_status`,
            { headers }
        );

        if (!profileResponse.ok) {
            const error = await profileResponse.text();

            console.error("Profile lookup failed:", error);

            return res.status(500).json({
                success: false,
                message: "Could not retrieve user profile",
                details: error
            });
        }

        const profiles = await profileResponse.json();

        if (!profiles.length) {
            return res.status(404).json({
                success: false,
                message: "User profile not found"
            });
        }

        const profile = profiles[0];

        const previousStatus = profile.account_status || "active";

        const newStatus =
            action === "suspend" ? "suspended" : "active";

        if (previousStatus === newStatus) {
            return res.status(400).json({
                success: false,
                message: `Account is already ${newStatus}`
            });
        }

        // 4. Update Supabase Auth
        const banDuration =
            action === "suspend" ? "876000h" : "none";

        const banResponse = await fetch(
            `${SUPABASE_URL}/auth/v1/admin/users/${user_id}`,
            {
                method: "PUT",
                headers,
                body: JSON.stringify({
                    ban_duration: banDuration
                })
            }
        );

        const banResult = await banResponse.text();

        if (!banResponse.ok) {
            console.error("Supabase Auth update failed:", banResult);

            return res.status(500).json({
                success: false,
                stage: "AUTH_UPDATE",
                message: "Supabase rejected the account login update",
                details: banResult
            });
        }

        // 5. Update JIBAD profile
        const updateResponse = await fetch(
            `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(user_id)}`,
            {
                method: "PATCH",
                headers: {
                    ...headers,
                    "Prefer": "return=representation"
                },
                body: JSON.stringify({
                    account_status: newStatus
                })
            }
        );

        const updateResult = await updateResponse.text();

        if (!updateResponse.ok) {
            console.error("Profile update failed:", updateResult);

            // Roll back Auth change
            await fetch(
                `${SUPABASE_URL}/auth/v1/admin/users/${user_id}`,
                {
                    method: "PUT",
                    headers,
                    body: JSON.stringify({
                        ban_duration:
                            action === "suspend" ? "none" : "876000h"
                    })
                }
            );

            return res.status(500).json({
                success: false,
                stage: "PROFILE_UPDATE",
                message: "Supabase Auth updated, but the JIBAD profile update failed. Auth change was rolled back.",
                details: updateResult
            });
        }

        // 6. Record administrator activity
        const auditResponse = await fetch(
            `${SUPABASE_URL}/rest/v1/admin_audit_logs`,
            {
                method: "POST",
                headers: {
                    ...headers,
                    "Prefer": "return=minimal"
                },
                body: JSON.stringify({
                    admin_user_id: admin.id,
                    admin_email: admin.email,
                    target_user_id: user_id,
                    action,
                    previous_status: previousStatus,
                    new_status: newStatus,
                    details: {
                        reason: reason || null,
                        target_name: profile.full_name || null
                    }
                })
            }
        );

        if (!auditResponse.ok) {
            const auditError = await auditResponse.text();

            console.error("Audit logging failed:", auditError);

            return res.status(200).json({
                success: true,
                audit_warning: true,
                message: `Account ${newStatus}, but audit logging failed`,
                account_status: newStatus
            });
        }

        return res.status(200).json({
            success: true,
            message: `Account successfully ${action === "suspend" ? "suspended" : "reactivated"}`,
            account_status: newStatus
        });

    } catch (error) {
        console.error("Admin user status error:", error);

        return res.status(500).json({
            success: false,
            message: error.message || "Unexpected server error"
        });
    }
}
