const CHAINS = {
  ethereum: "ethereum",
  bsc: "bsc",
  polygon: "polygon",
  arbitrum: "arbitrum",
  optimism: "optimism",
  base: "base",
  avalanche: "avalanche",
  core: "core",
  solana: "solana"
};

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Content-Type", "application/json");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "GET") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed"
    });
  }

  const chain = String(req.query.chain || "").toLowerCase();
  const address = String(req.query.address || "").trim();

  if (!chain || !address) {
    return res.status(400).json({
      success: false,
      message: "Provide chain and token address"
    });
  }

  if (!CHAINS[chain]) {
    return res.status(400).json({
      success: false,
      message: "Unsupported blockchain"
    });
  }

  // Validate EVM contract addresses
  if (chain !== "solana" &&
      !/^0x[a-fA-F0-9]{40}$/.test(address)) {
    return res.status(400).json({
      success: false,
      message: "Invalid token contract address"
    });
  }

  // Basic Solana address validation
  if (chain === "solana" &&
      !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) {
    return res.status(400).json({
      success: false,
      message: "Invalid Solana token address"
    });
  }

  try {
    const url =
      `https://api.dexscreener.com/token-pairs/v1/${CHAINS[chain]}/${encodeURIComponent(address)}`;

    const response = await fetch(url, {
      method: "GET",
      headers: {
        "Accept": "application/json"
      },
      signal: AbortSignal.timeout(12000)
    });

    if (!response.ok) {
      throw new Error(
        `Liquidity provider returned HTTP ${response.status}`
      );
    }

    const data = await response.json();

    if (!Array.isArray(data)) {
      throw new Error("Unexpected liquidity response");
    }

    const pools = data.map(pair => ({
      blockchain: pair.chainId,
      dex: pair.dexId,
      pairAddress: pair.pairAddress,

      baseToken: pair.baseToken,
      quoteToken: pair.quoteToken,

      priceUSD: pair.priceUsd || null,
      priceNative: pair.priceNative || null,

      liquidityUSD: pair.liquidity?.usd || 0,

      volume24h: pair.volume?.h24 || 0,

      transactions24h: pair.txns?.h24 || {
        buys: 0,
        sells: 0
      },

      priceChange24h: pair.priceChange?.h24 || null,

      marketCap: pair.marketCap || null,
      fdv: pair.fdv || null,

      pairCreatedAt: pair.pairCreatedAt || null,
      dexURL: pair.url || null
    }));

    pools.sort(
      (a, b) => b.liquidityUSD - a.liquidityUSD
    );

    const totalLiquidity = pools.reduce(
      (sum, pool) => sum + pool.liquidityUSD,
      0
    );

    return res.status(200).json({
      success: true,
      service: "JIBAD Liquidity Discovery API",

      requestedChain: chain,
      tokenAddress: address,

      poolsFound: pools.length,

      totalLiquidityUSD: totalLiquidity,

      hasLiquidity: pools.length > 0,

      source: "DEX Screener",

      pools
    });

  } catch (error) {
    return res.status(502).json({
      success: false,
      message: "Unable to retrieve liquidity data",
      error: error.message
    });
  }
};
