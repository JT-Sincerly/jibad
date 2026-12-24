const LIFI_API = "https://li.quest/v1";

const ALLOWED_ROUTES = [
    "chains",
    "tokens",
    "quote",
    "status"
];

function response(res, status, data) {
    return res.status(status).json(data);
}

function validAddress(address) {
    return /^0x[a-fA-F0-9]{40}$/.test(String(address || ""));
}

function validAmount(amount) {
    try {
        return /^\d+$/.test(String(amount)) &&
            BigInt(amount) > 0n;
    } catch {
        return false;
    }
}

function getQueryValue(value) {
    if (Array.isArray(value)) {
        return value[0];
    }

    return value;
}

async function lifiRequest(endpoint) {
    const headers = {
        Accept: "application/json"
    };

    if (process.env.LIFI_API_KEY) {
        headers["x-lifi-api-key"] =
            process.env.LIFI_API_KEY;
    }

    const controller = new AbortController();

    const timeout = setTimeout(() => {
        controller.abort();
    }, 25000);

    try {
        const result = await fetch(
            `${LIFI_API}${endpoint}`,
            {
                method: "GET",
                headers,
                signal: controller.signal
            }
        );

        const text = await result.text();

        let data;

        try {
            data = text ? JSON.parse(text) : {};
        } catch {
            throw new Error(
                `LI.FI returned an invalid response. HTTP ${result.status}`
            );
        }

        if (!result.ok) {
            const message =
                data.message ||
                data.error ||
                data.errors?.[0]?.message ||
                data.detail ||
                `LI.FI request failed with HTTP ${result.status}`;

            const error = new Error(message);

            error.status = result.status;
            error.details = data;

            throw error;
        }

        return data;

    } catch (error) {
        if (error.name === "AbortError") {
            throw new Error(
                "LI.FI request timed out. Please try again."
            );
        }

        throw error;

    } finally {
        clearTimeout(timeout);
    }
}

// ======================================
// GET SUPPORTED BLOCKCHAINS
// ======================================

async function getChains(res) {
    const data = await lifiRequest("/chains");

    const chains = Array.isArray(data.chains)
        ? data.chains
        : [];

    return response(res, 200, {
        success: true,
        service: "JIBAD Multi-Chain API",
        provider: "LI.FI",
        totalChains: chains.length,
        chains
    });
}

// ======================================
// GET TOKENS
// ======================================

async function getTokens(req, res) {
    const chainId = getQueryValue(req.query.chainId);

    if (
        !chainId ||
        !/^\d+$/.test(String(chainId))
    ) {
        return response(res, 400, {
            success: false,
            message: "A valid chainId is required."
        });
    }

    const data = await lifiRequest(
        `/tokens?chains=${encodeURIComponent(chainId)}`
    );

    const tokens =
        data.tokens?.[String(chainId)] || [];

    return response(res, 200, {
        success: true,
        chainId: Number(chainId),
        totalTokens: tokens.length,
        tokens
    });
}

// ======================================
// GET SWAP OR BRIDGE QUOTE
// ======================================

async function getQuote(req, res) {

    const fromChain = getQueryValue(req.query.fromChain);
    const toChain = getQueryValue(req.query.toChain);

    const fromToken = getQueryValue(req.query.fromToken);
    const toToken = getQueryValue(req.query.toToken);

    const fromAmount = getQueryValue(req.query.fromAmount);

    const fromAddress = getQueryValue(req.query.fromAddress);
    const toAddress = getQueryValue(req.query.toAddress);

    const slippage = getQueryValue(req.query.slippage);

    // CHECK REQUIRED PARAMETERS

    if (
        !fromChain ||
        !toChain ||
        !fromToken ||
        !toToken ||
        !fromAmount ||
        !fromAddress
    ) {
        return response(res, 400, {
            success: false,
            message: "Missing required quote parameters.",
            required: [
                "fromChain",
                "toChain",
                "fromToken",
                "toToken",
                "fromAmount",
                "fromAddress"
            ]
        });
    }

    // CHECK CHAIN IDS

    if (
        !/^\d+$/.test(String(fromChain)) ||
        !/^\d+$/.test(String(toChain))
    ) {
        return response(res, 400, {
            success: false,
            message: "Invalid blockchain ID."
        });
    }

    // CHECK TOKEN ADDRESSES

    if (
        !validAddress(fromToken) ||
        !validAddress(toToken)
    ) {
        return response(res, 400, {
            success: false,
            message: "Invalid token address."
        });
    }

    // CHECK WALLET ADDRESS

    if (!validAddress(fromAddress)) {
        return response(res, 400, {
            success: false,
            message: "Invalid sending wallet address."
        });
    }

    if (
        toAddress &&
        !validAddress(toAddress)
    ) {
        return response(res, 400, {
            success: false,
            message: "Invalid destination wallet address."
        });
    }

    // CHECK AMOUNT

    if (!validAmount(fromAmount)) {
        return response(res, 400, {
            success: false,
            message: "Invalid token amount. Amount must be in base units."
        });
    }

    // CHECK SLIPPAGE

    const slippageValue =
        slippage === undefined || slippage === ""
            ? 0.005
            : Number(slippage);

    if (
        !Number.isFinite(slippageValue) ||
        slippageValue < 0.001 ||
        slippageValue > 0.05
    ) {
        return response(res, 400, {
            success: false,
            message: "Slippage must be between 0.1% and 5%."
        });
    }

    // BUILD LI.FI QUOTE PARAMETERS

    const params = new URLSearchParams();

    params.set("fromChain", String(fromChain));
    params.set("toChain", String(toChain));

    params.set("fromToken", String(fromToken));
    params.set("toToken", String(toToken));

    params.set("fromAmount", String(fromAmount));

    params.set("fromAddress", String(fromAddress));

    params.set("slippage", String(slippageValue));

    if (toAddress) {
        params.set("toAddress", String(toAddress));
    }

    // REQUEST QUOTE

    const data = await lifiRequest(
        `/quote?${params.toString()}`
    );

    if (!data || !data.estimate) {
        return response(res, 502, {
            success: false,
            message: "LI.FI did not return a valid swap estimate.",
            provider: "LI.FI"
        });
    }

    // RETURN QUOTE

    return response(res, 200, {
        success: true,
        service: "JIBAD Swap & Bridge",
        provider: "LI.FI",

        quote: data,

        estimate: data.estimate,

        transactionRequest:
            data.transactionRequest || null,

        execution: {
            transactionAvailable:
                Boolean(data.transactionRequest),

            submitted: false
        },

        quotedAt: new Date().toISOString()
    });
}

// ======================================
// CHECK TRANSACTION STATUS
// ======================================

async function getStatus(req, res) {

    const txHash = getQueryValue(req.query.txHash);
    const bridge = getQueryValue(req.query.bridge);

    const fromChain = getQueryValue(req.query.fromChain);
    const toChain = getQueryValue(req.query.toChain);

    if (!txHash) {
        return response(res, 400, {
            success: false,
            message: "Transaction hash is required."
        });
    }

    const params = new URLSearchParams();

    params.set("txHash", String(txHash));

    if (bridge) {
        params.set("bridge", String(bridge));
    }

    if (fromChain) {
        params.set("fromChain", String(fromChain));
    }

    if (toChain) {
        params.set("toChain", String(toChain));
    }

    const data = await lifiRequest(
        `/status?${params.toString()}`
    );

    return response(res, 200, {
        success: true,
        provider: "LI.FI",
        status: data
    });
}

// ======================================
// MAIN API HANDLER
// ======================================

export default async function handler(req, res) {

    res.setHeader(
        "Access-Control-Allow-Origin",
        "*"
    );

    res.setHeader(
        "Access-Control-Allow-Methods",
        "GET, OPTIONS"
    );

    res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type"
    );

    res.setHeader(
        "Cache-Control",
        "no-store"
    );

    if (req.method === "OPTIONS") {
        return res.status(200).end();
    }

    if (req.method !== "GET") {
        return response(res, 405, {
            success: false,
            message: "Method not allowed."
        });
    }

    const route = String(
        getQueryValue(req.query.route) || "chains"
    );

    if (!ALLOWED_ROUTES.includes(route)) {
        return response(res, 404, {
            success: false,
            message: "API route not found."
        });
    }

    try {

        switch (route) {

            case "chains":
                return await getChains(res);

            case "tokens":
                return await getTokens(req, res);

            case "quote":
                return await getQuote(req, res);

            case "status":
                return await getStatus(req, res);

            default:
                return response(res, 404, {
                    success: false,
                    message: "Unknown API route."
                });
        }

        } catch (error) {

        console.error(
            "JIBAD Blockchain API Error:",
            {
                route,
                message: error.message,
                status: error.status,
                details: error.details
            }
        );

        return response(
            res,
            error.status && error.status >= 400 &&
            error.status < 600
                ? error.status
                : 502,
            {
                success: false,

                // Show the real error to the frontend
                message: error.message ||
                    `JIBAD ${route} request failed.`,

                error: error.message,

                upstreamStatus: error.status || null,

                details: error.details || null,

                provider: "LI.FI",

                route
            }
        );
    }
}
