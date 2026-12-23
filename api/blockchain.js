const CHAINS = [
  {
    id: "core",
    name: "Core",
    type: "EVM",
    chainId: 1116,
    symbol: "CORE",
    rpc: "https://rpc.coredao.org",
    explorer: "https://scan.coredao.org",
    enabled: true
  },
  {
    id: "ethereum",
    name: "Ethereum",
    type: "EVM",
    chainId: 1,
    symbol: "ETH",
    rpc: "https://ethereum-rpc.publicnode.com",
    explorer: "https://etherscan.io",
    enabled: true
  },
  {
    id: "bsc",
    name: "BNB Smart Chain",
    type: "EVM",
    chainId: 56,
    symbol: "BNB",
    rpc: "https://bsc-rpc.publicnode.com",
    explorer: "https://bscscan.com",
    enabled: true
  },
  {
    id: "polygon",
    name: "Polygon",
    type: "EVM",
    chainId: 137,
    symbol: "POL",
    rpc: "https://polygon-bor-rpc.publicnode.com",
    explorer: "https://polygonscan.com",
    enabled: true
  },
  {
    id: "arbitrum",
    name: "Arbitrum One",
    type: "EVM",
    chainId: 42161,
    symbol: "ETH",
    rpc: "https://arbitrum-one-rpc.publicnode.com",
    explorer: "https://arbiscan.io",
    enabled: true
  },
  {
    id: "optimism",
    name: "Optimism",
    type: "EVM",
    chainId: 10,
    symbol: "ETH",
    rpc: "https://optimism-rpc.publicnode.com",
    explorer: "https://optimistic.etherscan.io",
    enabled: true
  },
  {
    id: "base",
    name: "Base",
    type: "EVM",
    chainId: 8453,
    symbol: "ETH",
    rpc: "https://base-rpc.publicnode.com",
    explorer: "https://basescan.org",
    enabled: true
  },
  {
    id: "avalanche",
    name: "Avalanche",
    type: "EVM",
    chainId: 43114,
    symbol: "AVAX",
    rpc: "https://avalanche-c-chain-rpc.publicnode.com",
    explorer: "https://snowtrace.io",
    enabled: true
  },
  {
    id: "solana",
    name: "Solana",
    type: "SOLANA",
    chainId: null,
    symbol: "SOL",
    rpc: "https://api.mainnet-beta.solana.com",
    explorer: "https://explorer.solana.com",
    enabled: true
  }
];

async function checkChain(chain) {
  const start = Date.now();
  const controller = new AbortController();

  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const payload = chain.type === "SOLANA"
      ? {
          jsonrpc: "2.0",
          id: 1,
          method: "getSlot",
          params: []
        }
      : {
          jsonrpc: "2.0",
          id: 1,
          method: "eth_blockNumber",
          params: []
        };

    const response = await fetch(chain.rpc, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(`RPC HTTP ${response.status}`);
    }

    const data = await response.json();

    if (data.error || data.result == null) {
      throw new Error(data.error?.message || "Invalid RPC response");
    }

    const blockNumber = chain.type === "SOLANA"
      ? Number(data.result)
      : parseInt(data.result, 16);

    return {
      id: chain.id,
      name: chain.name,
      status: "online",
      blockNumber,
      responseTime: Date.now() - start,
      error: null
    };

  } catch (error) {
    return {
      id: chain.id,
      name: chain.name,
      status: "offline",
      blockNumber: null,
      responseTime: Date.now() - start,
      error: error.name === "AbortError"
        ? "RPC request timed out"
        : error.message
    };

  } finally {
    clearTimeout(timeout);
  }
}

module.exports = async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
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

  const route = String(req.query.route || "chains");

  if (route === "chains") {
    const requestedChain = req.query.chain;

    if (requestedChain) {
      const chain = CHAINS.find(
        item => item.id === String(requestedChain).toLowerCase()
      );

      if (!chain || !chain.enabled) {
        return res.status(404).json({
          success: false,
          message: "Blockchain not found or disabled"
        });
      }

      return res.status(200).json({
        success: true,
        chain
      });
    }

    return res.status(200).json({
      success: true,
      service: "JIBAD Multi-Chain API",
      version: "1.0.0",
      totalChains: CHAINS.filter(c => c.enabled).length,
      chains: CHAINS.filter(c => c.enabled)
    });
  }

  if (route === "chain-health") {
    const results = await Promise.all(
      CHAINS.map(checkChain)
    );

    const online = results.filter(
      chain => chain.status === "online"
    ).length;

    return res.status(200).json({
      success: true,
      service: "JIBAD Multi-Chain Health API",
      totalChains: results.length,
      online,
      offline: results.length - online,
      checkedAt: new Date().toISOString(),
      chains: results
    });
  }

  return res.status(404).json({
    success: false,
    message: "API route not found"
  });
};
