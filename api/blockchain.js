const LIFI_API = "https://li.quest/v1";

const ALLOWED_ROUTES = [
    "chains",
    "tokens",
    "quote"
];

function response(res, status, data) {
    return res.status(status).json(data);
}

function validAddress(address) {
    return /^0x[a-fA-F0-9]{40}$/.test(address);
}

function validAmount(amount) {
    return /^\d+$/.test(String(amount)) &&
        BigInt(amount) > 0n;
}

async function lifiRequest(endpoint) {
    const headers = {
        "Accept": "application/json"
    };

    if (process.env.LIFI_API_KEY) {
        headers["x-lifi-api-key"] =
            process.env.LIFI_API_KEY;
    }

    const result = await fetch(
        `${LIFI_API}${endpoint}`,
        {
            method: "GET",
            headers
        }
    );

    const data = await result.json();

    if (!result.ok) {
        throw new Error(
            data.message ||
            data.error ||
            `LI.FI request failed: ${result.status}`
        );
    }

    return data;
}

// ========================================
// GET SUPPORTED BLOCKCHAINS
// ========================================

async function getChains(res) {
    const data = await lifiRequest("/chains");

    return response(res, 200, {
        success: true,
        service: "JIBAD Multi-Chain API",
        provider: "LI.FI",
        chains: data.chains || []
    });
}

// ========================================
// GET TOKENS
// ========================================

async function getTokens(req, res) {
    const chainId = req.query.chainId;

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
        data.tokens?.[chainId] || [];

    return response(res, 200, {
        success: true,
        chainId: Number(chainId),
        totalTokens: tokens.length,
        tokens
    });
}

// ========================================
// GET SWAP OR BRIDGE QUOTE
// ========================================

async function getQuote(req, res) {
    const {
        fromChain,
        toChain,
        fromToken,
        toToken,
        fromAmount,
        fromAddress,
        slippage
    } = req.query;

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
            message:
                "Required: fromChain, toChain, fromToken, toToken, fromAmount and fromAddress."
        });
    }

    if (
        !/^\d+$/.test(String(fromChain)) ||
        !/^\d+$/.test(String(toChain))
    ) {
        return response(res, 400, {
            success: false,
            message: "Invalid blockchain ID."
        });
    }

    if (
        !validAddress(fromToken) ||
        !validAddress(toToken) ||
        !validAddress(fromAddress)
    ) {
        return response(res, 400, {
            success: false,
            message: "Invalid EVM address."
        });
    }

    if (!validAmount(fromAmount)) {
        return response(res, 400, {
            success: false,
            message: "Invalid token amount."
        });
    }

    const slippageValue =
        slippage === undefined ? 0.005 : Number(slippage);

    if (
        !Number.isFinite(slippageValue) ||
        slippageValue < 0.001 ||
        slippageValue > 0.05
    ) {
        return response(res, 400, {
            success: false,
            message:
                "Slippage must be between 0.1% and 5%."
        });
    }

    const params = new URLSearchParams({
        fromChain: String(fromChain),
        toChain: String(toChain),
        fromToken,
        toToken,
        fromAmount: String(fromAmount),
        fromAddress,
        slippage: String(slippageValue)
    });

    const data = await lifiRequest(
        `/quote?${params.toString()}`
    );

    return response(res, 200, {
        success: true,
        service: "JIBAD Swap & Bridge",
        provider: "LI.FI",

        quote: data,

        execution: {
            transactionAvailable:
                Boolean(data.transactionRequest),
            submitted: false
        },

        quotedAt: new Date().toISOString()
    });
}

// ========================================
// MAIN API HANDLER
// ========================================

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
        req.query.route || "chains"
    );

    if (!ALLOWED_ROUTES.includes(route)) {
        return response(res, 404, {
            success: false,
            message: "API route not found."
        });
    }

    try {

        if (route === "chains") {
            return await getChains(res);
        }

        if (route === "tokens") {
            return await getTokens(req, res);
        }

        if (route === "quote") {
            return await getQuote(req, res);
        }

    } catch (error) {

        console.error(
            "JIBAD Blockchain API Error:",
            error
        );

        return response(res, 502, {
            success: false,
            message: "Unable to retrieve blockchain data.",
            error: error.message
        });
    }
}
