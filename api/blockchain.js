const LIFI_API = "https://li.quest/v1";

const ALLOWED_ROUTES = [
    "chains",
    "tokens",
    "token",
    "quote",
    "status"
];

const CACHE_DURATION = 5 * 60 * 1000;

const tokenCache = new Map();
let chainsCache = null;
let chainsCacheTime = 0;

function response(res, status, data) {
    return res.status(status).json(data);
}

function validAddress(address) {
    return /^0x[a-fA-F0-9]{40}$/.test(
        String(address || "")
    );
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
    return Array.isArray(value) ? value[0] : value;
}

function getString(value) {
    return String(getQueryValue(value) || "").trim();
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

    const timeout = setTimeout(
        () => controller.abort(),
        25000
    );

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
                `LI.FI returned invalid JSON. HTTP ${result.status}`
            );
        }

        if (!result.ok) {

            const error = new Error(
                data.message ||
                data.error ||
                data.errors?.[0]?.message ||
                `LI.FI request failed: ${result.status}`
            );

            error.status = result.status;
            error.details = data;

            throw error;
        }

        return data;

    } catch (error) {

        if (error.name === "AbortError") {
            throw new Error(
                "LI.FI request timed out. Try again."
            );
        }

        throw error;

    } finally {
        clearTimeout(timeout);
    }
}

// ======================================
// BLOCKCHAINS
// ======================================

async function getChains(res) {

    if (
        chainsCache &&
        Date.now() - chainsCacheTime < CACHE_DURATION
    ) {
        return response(res, 200, {
            success: true,
            chains: chainsCache,
            cached: true
        });
    }

    const data = await lifiRequest("/chains");

    const chains = Array.isArray(data.chains)
        ? data.chains
        : [];

    chainsCache = chains;
    chainsCacheTime = Date.now();

    return response(res, 200, {
        success: true,
        provider: "LI.FI",
        totalChains: chains.length,
        chains
    });
}

// ======================================
// TOKEN LIST
// ======================================

async function fetchTokens(chainId) {

    const key = String(chainId);

    const cached = tokenCache.get(key);

    if (
        cached &&
        Date.now() - cached.time < CACHE_DURATION
    ) {
        return cached.tokens;
    }

    const data = await lifiRequest(
        `/tokens?chains=${encodeURIComponent(key)}`
    );

    const tokens = data.tokens?.[key] || [];

    tokenCache.set(key, {
        tokens,
        time: Date.now()
    });

    return tokens;
}

async function getTokens(req, res) {

    const chainId = getString(req.query.chainId);

    if (!/^\d+$/.test(chainId)) {
        return response(res, 400, {
            success: false,
            message: "A valid chainId is required."
        });
    }

    const tokens = await fetchTokens(chainId);

    return response(res, 200, {
        success: true,
        chainId: Number(chainId),
        totalTokens: tokens.length,
        tokens
    });
}

// ======================================
// SEARCH OR LOOKUP TOKEN
// ======================================

async function getToken(req, res) {

    const chainId = getString(req.query.chainId);

    const address = getString(req.query.address);

    const search = getString(req.query.search);

    if (!/^\d+$/.test(chainId)) {
        return response(res, 400, {
            success: false,
            message: "A valid chainId is required."
        });
    }

    if (!address && !search) {
        return response(res, 400, {
            success: false,
            message: "Enter a token name, symbol or contract address."
        });
    }

    if (address && !validAddress(address)) {
        return response(res, 400, {
            success: false,
            message: "Invalid EVM contract address."
        });
    }

    const tokens = await fetchTokens(chainId);

    let matches;

    if (address) {

        matches = tokens.filter(token =>
            token.address.toLowerCase() ===
            address.toLowerCase()
        );

        if (matches.length) {

            return response(res, 200, {
                success: true,
                found: true,
                source: "LI.FI token list",
                tokens: matches
            });
        }

        // Allow custom token addresses.
        // LI.FI can attempt on-chain discovery
        // when a quote is requested using this address.

        return response(res, 200, {
            success: true,
            found: false,
            customToken: true,
            message: "Token not found in the curated list. Verify its on-chain details before trading.",
            token: {
                address,
                chainId: Number(chainId),
                symbol: null,
                name: "Custom token",
                decimals: null,
                logoURI: null,
                verificationStatus: "unknown"
            }
        });
    }

    const query = search.toLowerCase();

    matches = tokens.filter(token => {

        const name = String(token.name || "").toLowerCase();

        const symbol = String(token.symbol || "").toLowerCase();

        const contract = String(token.address || "").toLowerCase();

        return (
            name.includes(query) ||
            symbol.includes(query) ||
            contract.includes(query)
        );
    });

    return response(res, 200, {
        success: true,
        chainId: Number(chainId),
        total: matches.length,
        tokens: matches.slice(0, 50)
    });
}

// ======================================
// SWAP AND BRIDGE QUOTES
// ======================================

async function getQuote(req, res) {

    const fromChain = getString(req.query.fromChain);
    const toChain = getString(req.query.toChain);

    const fromToken = getString(req.query.fromToken);
    const toToken = getString(req.query.toToken);

    const fromAmount = getString(req.query.fromAmount);

    const fromAddress = getString(req.query.fromAddress);
    const toAddress = getString(req.query.toAddress);

    const slippage = getString(req.query.slippage);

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
            message: "Missing required quote parameters."
        });
    }

    if (
        !/^\d+$/.test(fromChain) ||
        !/^\d+$/.test(toChain)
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
            message: "Invalid token or wallet address."
        });
    }

    if (toAddress && !validAddress(toAddress)) {
        return response(res, 400, {
            success: false,
            message: "Invalid destination wallet address."
        });
    }

    if (!validAmount(fromAmount)) {
        return response(res, 400, {
            success: false,
            message: "Invalid token amount."
        });
    }

    const slippageValue = slippage
        ? Number(slippage)
        : 0.005;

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

    const params = new URLSearchParams({
        fromChain,
        toChain,
        fromToken,
        toToken,
        fromAmount,
        fromAddress,
        slippage: String(slippageValue)
    });

    if (toAddress) {
        params.set("toAddress", toAddress);
    }

    const data = await lifiRequest(
        `/quote?${params.toString()}`
    );

    if (!data?.estimate) {
        return response(res, 502, {
            success: false,
            message: "No valid route or estimate was returned."
        });
    }

    return response(res, 200, {
        success: true,
        provider: "LI.FI",
        quote: data,
        estimate: data.estimate,
        transactionRequest:
            data.transactionRequest || null,
        quotedAt: new Date().toISOString()
    });
}

// ======================================
// TRANSACTION STATUS
// ======================================

async function getStatus(req, res) {

    const txHash = getString(req.query.txHash);

    const fromChain = getString(req.query.fromChain);

    const toChain = getString(req.query.toChain);

    if (!/^0x[a-fA-F0-9]{64}$/.test(txHash)) {
        return response(res, 400, {
            success: false,
            message: "A valid transaction hash is required."
        });
    }

    const params = new URLSearchParams({
        txHash
    });

    if (fromChain) {
        params.set("fromChain", fromChain);
    }

    if (toChain) {
        params.set("toChain", toChain);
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
// MAIN HANDLER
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

    res.setHeader("Cache-Control", "no-store");

    if (req.method === "OPTIONS") {
        return res.status(200).end();
    }

    if (req.method !== "GET") {
        return response(res, 405, {
            success: false,
            message: "Method not allowed."
        });
    }

    const route = getString(req.query.route) || "chains";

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

            case "token":
                return await getToken(req, res);

            case "quote":
                return await getQuote(req, res);

            case "status":
                return await getStatus(req, res);

            default:
                return response(res, 404, {
                    success: false,
                    message: "Unknown route."
                });
        }

    } catch (error) {

        console.error("JIBAD API ERROR:", {
            route,
            message: error.message,
            status: error.status
        });

        return response(
            res,
            error.status || 502,
            {
                success: false,
                message: error.message ||
                    "JIBAD blockchain service failed.",
                provider: "LI.FI",
                route
            }
        );
    }
}
