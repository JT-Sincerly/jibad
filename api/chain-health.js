const CHAINS = [
  {
    id: "core",
    name: "Core",
    type: "EVM",
    rpc: "https://rpc.coredao.org"
  },
  {
    id: "ethereum",
    name: "Ethereum",
    type: "EVM",
    rpc: "https://ethereum-rpc.publicnode.com"
  },
  {
    id: "bsc",
    name: "BNB Smart Chain",
    type: "EVM",
    rpc: "https://bsc-rpc.publicnode.com"
  },
  {
    id: "polygon",
    name: "Polygon",
    type: "EVM",
    rpc: "https://polygon-bor-rpc.publicnode.com"
  },
  {
    id: "arbitrum",
    name: "Arbitrum One",
    type: "EVM",
    rpc: "https://arbitrum-one-rpc.publicnode.com"
  },
  {
    id: "optimism",
    name: "Optimism",
    type: "EVM",
    rpc: "https://optimism-rpc.publicnode.com"
  },
  {
    id: "base",
    name: "Base",
    type: "EVM",
    rpc: "https://base-rpc.publicnode.com"
  },
  {
    id: "avalanche",
    name: "Avalanche",
    type: "EVM",
    rpc: "https://avalanche-c-chain-rpc.publicnode.com"
  },
  {
    id: "solana",
    name: "Solana",
    type: "SOLANA",
    rpc: "https://api.mainnet-beta.solana.com"
  }
];

async function checkChain(chain) {
  const start = Date.now();

  try {
    const controller = new AbortController();

    const timeout = setTimeout(() => {
      controller.abort();
    }, 8000);

    const payload =
      chain.type === "SOLANA"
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

    clearTimeout(timeout);

    if (!response.ok) {
      throw new Error(`RPC returned HTTP ${response.status}`);
    }

    const data = await response.json();

    if (data.error) {
      throw new Error(data.error.message || "RPC error");
    }

    if (data.result === undefined || data.result === null) {
      throw new Error("Invalid RPC response");
    }

    const blockNumber =
      chain.type === "SOLANA"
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

  const results = await Promise.all(
    CHAINS.map(chain => checkChain(chain))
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
};
